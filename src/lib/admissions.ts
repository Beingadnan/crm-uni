import { and, eq, gte, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { activities, appointments, applications, courses, documentVersions, leadDocuments, leads, statuses, tasks, teamMembers, type Application, type Lead } from "../db/schema.ts";
import { fireEvent } from "./automations.ts";
import { ActionError, changeStage, getLeadFor, visibleOwners } from "./leadActions.ts";
import { notify } from "./notify.ts";
import { refreshCommission } from "./partners.ts";
import { can, type Actor } from "./permissions.ts";
import { markWork } from "./callClock.ts";

export const APPLICATION_LABEL: Record<Application["status"], string> = {
  draft: "Started",
  ready: "Ready to submit",
  submitted: "Submitted",
  info_requested: "University asked for more",
  on_hold: "On hold",
  under_review: "Under review",
  accepted: "Accepted",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};
export const DOCUMENT_LABEL = { pending: "Pending", received: "Received", verified: "Verified", rejected: "Rejected" } as const;
export const APPOINTMENT_KINDS = ["counselling", "call", "visit", "document check", "other"] as const;

function mustEdit(a: Actor) {
  if (!can(a, "leads.edit")) throw new ActionError("Your role can't change students");
}

/** Moves a lead forward to `key` only if it is still before that stage; stage rules can block it quietly. */
async function nudgeStage(db: DB, a: Actor, lead: Lead, key: string, followUpAt: Date | null, now: Date) {
  const [cur] = await db.select().from(statuses).where(eq(statuses.key, lead.statusKey));
  const [to] = await db.select().from(statuses).where(eq(statuses.key, key));
  if (!cur || !to || !to.active) return false;
  if (cur.kind === "pipeline" && cur.sort >= to.sort) return false;
  if (cur.kind !== "pipeline" && cur.isClosed && !cur.needsFollowUp) return false;
  try {
    // An overdue follow-up is replaced: moving forward is a fresh step with its own next action.
    const keep = lead.nextFollowUpAt && lead.nextFollowUpAt > now ? lead.nextFollowUpAt : null;
    await changeStage(db, a, lead.id, key, followUpAt ?? keep ?? new Date(now.getTime() + 86_400_000), now);
    return true;
  } catch (e) {
    if (e instanceof ActionError) return false;
    throw e;
  }
}

// ---------- Applications ----------

export type ApplicationInput = {
  id?: string;
  leadId: string;
  courseId?: string | null;
  university: string;
  course: string;
  intake?: string | null;
  campus?: string | null;
  appNo?: string | null;
  notes?: string | null;
  deadline?: string | null;
  feePaise?: number | null;
  nextAction?: string | null;
  offerType?: string | null;
  offerDeadline?: string | null;
  studentDecision?: string | null;
};
export const OFFER_TYPES = ["Confirmed", "Conditional", "Provisional"] as const;
export const STUDENT_DECISIONS = ["Shared with student", "Reviewing", "Accepted", "Declined", "Expired"] as const;
const isDay = (v: string | null | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export async function saveApplication(db: DB, a: Actor, input: ApplicationInput, now = new Date()) {
  mustEdit(a);
  const lead = await getLeadFor(db, a, input.leadId);
  let { university, course } = input;
  if (input.courseId) {
    const [c] = await db.select().from(courses).where(eq(courses.id, input.courseId));
    if (!c) throw new ActionError("Unknown course");
    university = c.university;
    course = c.name;
    if (!lead.feeTotalPaise && c.feeTotalPaise) await db.update(leads).set({ feeTotalPaise: c.feeTotalPaise }).where(eq(leads.id, lead.id));
  }
  if (!university.trim() || !course.trim()) throw new ActionError("Pick the university and course");
  const data = {
    courseId: input.courseId || null,
    university: university.trim().slice(0, 120),
    course: course.trim().slice(0, 160),
    intake: input.intake?.trim().slice(0, 60) || null,
    campus: input.campus?.trim().slice(0, 80) || null,
    appNo: input.appNo?.trim().slice(0, 80) || null,
    notes: input.notes?.trim().slice(0, 2000) || null,
    deadline: isDay(input.deadline),
    feePaise: input.feePaise && input.feePaise > 0 ? Math.round(input.feePaise) : null,
    nextAction: input.nextAction?.trim().slice(0, 160) || null,
    offerType: input.offerType && (OFFER_TYPES as readonly string[]).includes(input.offerType) ? input.offerType : null,
    offerDeadline: isDay(input.offerDeadline),
    studentDecision: input.studentDecision && (STUDENT_DECISIONS as readonly string[]).includes(input.studentDecision) ? input.studentDecision : null,
    updatedAt: now,
  };
  if (input.id) {
    const [old] = await db.select({ deadline: applications.deadline }).from(applications).where(eq(applications.id, input.id));
    // A new deadline starts the reminders again.
    const [row] = await db.update(applications).set({ ...data, ...(old && old.deadline !== data.deadline ? { deadlineAlerted: null } : {}) }).where(and(eq(applications.id, input.id), eq(applications.leadId, lead.id))).returning();
    if (!row) throw new ActionError("Unknown application");
    return row;
  }
  const [row] = await db.insert(applications).values({ ...data, leadId: lead.id, createdBy: a.id, createdAt: now }).returning();
  await db.insert(activities).values({ leadId: lead.id, actorId: a.id, type: "application", body: `Application started: ${row.course}, ${row.university}`, meta: { application: row.id }, createdAt: now });
  // Keep the lead's course in step with what they actually applied for.
  if (!lead.course || !lead.university) await db.update(leads).set({ course: lead.course || row.course, university: lead.university || row.university, updatedAt: now }).where(eq(leads.id, lead.id));
  await nudgeStage(db, a, lead, "application_started", null, now);
  await markWork(db, lead.id, now);
  return row;
}

export async function setApplicationStatus(db: DB, a: Actor, id: string, status: Application["status"], now = new Date()) {
  mustEdit(a);
  const [app] = await db.select().from(applications).where(eq(applications.id, id));
  if (!app) throw new ActionError("Unknown application");
  const lead = await getLeadFor(db, a, app.leadId);
  if (app.status === status) return app;
  const [row] = await db
    .update(applications)
    .set({
      status,
      updatedAt: now,
      ...(status === "submitted" && !app.submittedAt ? { submittedAt: now } : {}),
      ...(status === "accepted" || status === "rejected" ? { decidedAt: now } : {}),
    })
    .where(eq(applications.id, id))
    .returning();
  await db.insert(activities).values({ leadId: lead.id, actorId: a.id, type: "application", body: `Application ${APPLICATION_LABEL[status].toLowerCase()}: ${app.course}, ${app.university}`, meta: { application: id, from: app.status, to: status }, createdAt: now });
  if (lead.ownerId && lead.ownerId !== a.id) {
    await notify(db, [lead.ownerId], { type: "application", leadId: lead.id, title: `${lead.name}: application ${APPLICATION_LABEL[status].toLowerCase()}`, body: `${app.course}, ${app.university}` }, now);
  }
  // An offer needs the student's answer: one task for the counsellor, made once.
  if (status === "accepted" && lead.ownerId) {
    const title = `Get ${lead.name}'s decision on the ${app.university} offer`;
    const [have] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.leadId, lead.id), eq(tasks.title, title))).limit(1);
    if (!have) {
      const due = app.offerDeadline ? new Date(`${app.offerDeadline}T11:00:00+05:30`) : new Date(now.getTime() + 2 * 86_400_000);
      await db.insert(tasks).values({ title, leadId: lead.id, assigneeId: lead.ownerId, createdBy: a.id, category: "Admission", priority: "high", dueAt: due > now ? due : new Date(now.getTime() + 86_400_000), createdAt: now });
    }
  }
  if (status === "submitted") {
    await nudgeStage(db, a, lead, "application_submitted", null, now);
    await fireEvent(db, "application_submitted", lead.id, { now });
  }
  return row;
}

// ---------- Documents ----------

export async function addDocument(db: DB, a: Actor, leadId: string, name: string, now = new Date()) {
  mustEdit(a);
  const lead = await getLeadFor(db, a, leadId);
  const n = name.trim().slice(0, 120);
  if (!n) throw new ActionError("Name the document");
  const ins = await db.insert(leadDocuments).values({ leadId: lead.id, name: n, createdAt: now }).onConflictDoNothing().returning();
  if (!ins.length) throw new ActionError("That document is already on the list");
  return ins[0];
}

export async function setDocumentStatus(db: DB, a: Actor, id: string, status: "pending" | "received" | "verified" | "rejected", note: string | null, now = new Date()) {
  mustEdit(a);
  if (status === "rejected" && !note?.trim()) throw new ActionError("Say why the document was rejected");
  const [doc] = await db.select().from(leadDocuments).where(eq(leadDocuments.id, id));
  if (!doc) throw new ActionError("Unknown document");
  const lead = await getLeadFor(db, a, doc.leadId);
  await db
    .update(leadDocuments)
    .set({
      status,
      note: note?.trim().slice(0, 500) || (status === "rejected" ? doc.note : null),
      ...(status === "verified" ? { verifiedBy: a.id, verifiedAt: now } : { verifiedBy: null, verifiedAt: null }),
    })
    .where(eq(leadDocuments.id, id));
  await db.insert(activities).values({ leadId: lead.id, actorId: a.id, type: "document", body: `${doc.name}: ${DOCUMENT_LABEL[status].toLowerCase()}${note ? ` (${note.trim().slice(0, 200)})` : ""}`, createdAt: now });
  if (status === "verified") await checkDocumentsComplete(db, a, lead, now);
}

export async function recordUpload(db: DB, a: Actor, id: string, file: { blobPath: string; fileName: string; mime: string; size: number }, now = new Date()) {
  const [doc] = await db.select().from(leadDocuments).where(eq(leadDocuments.id, id));
  if (!doc) throw new ActionError("Unknown document");
  const lead = await getLeadFor(db, a, doc.leadId);
  // The old file is kept as a version, never deleted.
  if (doc.blobPath && doc.blobPath !== file.blobPath) {
    await db.insert(documentVersions).values({ documentId: doc.id, blobPath: doc.blobPath, fileName: doc.fileName, mime: doc.mime, size: doc.size, status: doc.status, note: doc.note, uploadedBy: doc.uploadedBy, uploadedAt: doc.uploadedAt, replacedAt: now });
  }
  await db
    .update(leadDocuments)
    .set({ ...file, status: "received", uploadedBy: a.id, uploadedAt: now, verifiedBy: null, verifiedAt: null })
    .where(eq(leadDocuments.id, id));
  await db.insert(activities).values({ leadId: lead.id, actorId: a.id, type: "document", body: `${doc.name} uploaded (${file.fileName})`, createdAt: now });
  if (lead.ownerId && lead.ownerId !== a.id) {
    await notify(db, [lead.ownerId], { type: "document", leadId: lead.id, title: `${lead.name}: ${doc.name} received` }, now);
  }
  return { previous: null as string | null };
}

/** All documents verified: say so on the timeline, move the student on, and run "documents complete" automations. */
async function checkDocumentsComplete(db: DB, a: Actor, lead: Lead, now: Date) {
  const [{ total, verified }] = await db
    .select({ total: sql<number>`count(*)::int`, verified: sql<number>`count(*) filter (where ${leadDocuments.status} = 'verified')::int` })
    .from(leadDocuments)
    .where(eq(leadDocuments.leadId, lead.id));
  if (!total || total !== verified) return;
  await db.insert(activities).values({ leadId: lead.id, actorId: a.id, type: "document", body: "All documents verified", createdAt: now });
  await nudgeStage(db, a, lead, "documents_verified", null, now);
  await fireEvent(db, "documents_complete", lead.id, { now });
}

// ---------- Appointments ----------

export async function bookAppointment(
  db: DB,
  a: Actor,
  input: { leadId: string; ownerId?: string | null; startsAt: Date; durationMin: number; kind: string; note?: string | null },
  now = new Date(),
) {
  mustEdit(a);
  const lead = await getLeadFor(db, a, input.leadId);
  if (input.startsAt.getTime() < now.getTime() - 10 * 60_000) throw new ActionError("Pick a time that is not in the past");
  let ownerId = input.ownerId || lead.ownerId || a.id;
  if (ownerId !== a.id && ownerId !== lead.ownerId) {
    const owners = await visibleOwners(db, a);
    if (owners !== "all" && !owners.includes(ownerId)) ownerId = a.id;
  }
  const [owner] = await db.select().from(teamMembers).where(and(eq(teamMembers.id, ownerId), eq(teamMembers.active, true), ne(teamMembers.role, "partner")));
  if (!owner) throw new ActionError("Pick someone active to hold it");
  const kind = (APPOINTMENT_KINDS as readonly string[]).includes(input.kind) ? input.kind : "counselling";
  const [row] = await db
    .insert(appointments)
    .values({ leadId: lead.id, ownerId: owner.id, kind, startsAt: input.startsAt, durationMin: Math.min(480, Math.max(10, input.durationMin)), note: input.note?.trim().slice(0, 500) || null, createdBy: a.id, createdAt: now })
    .returning();
  await db.insert(activities).values({ leadId: lead.id, actorId: a.id, type: "appointment", body: `${kind[0].toUpperCase()}${kind.slice(1)} booked with ${owner.name}`, meta: { appointment: row.id, at: row.startsAt.toISOString() }, createdAt: now });
  if (owner.id !== a.id) await notify(db, [owner.id], { type: "appointment", leadId: lead.id, title: `${kind} booked with ${lead.name}`, body: `By ${a.name}` }, now);
  if (!lead.nextFollowUpAt || lead.nextFollowUpAt > row.startsAt) await db.update(leads).set({ nextFollowUpAt: row.startsAt, updatedAt: now }).where(eq(leads.id, lead.id));
  if (kind === "counselling") await nudgeStage(db, a, lead, "counselling_scheduled", row.startsAt, now);
  await markWork(db, lead.id, now);
  return row;
}

export async function setAppointmentStatus(db: DB, a: Actor, id: string, status: "scheduled" | "done" | "cancelled" | "no_show", now = new Date()) {
  mustEdit(a);
  const [ap] = await db.select().from(appointments).where(eq(appointments.id, id));
  if (!ap) throw new ActionError("Unknown appointment");
  const lead = await getLeadFor(db, a, ap.leadId);
  await db.update(appointments).set({ status, updatedAt: now }).where(eq(appointments.id, id));
  const label = { scheduled: "rebooked", done: "done", cancelled: "cancelled", no_show: "missed (no show)" }[status];
  await db.insert(activities).values({ leadId: lead.id, actorId: a.id, type: "appointment", body: `${ap.kind[0].toUpperCase()}${ap.kind.slice(1)} ${label}`, meta: { appointment: id }, createdAt: now });
  if (status === "done" && ap.kind === "counselling") await nudgeStage(db, a, lead, "counselling_completed", new Date(now.getTime() + 86_400_000), now);
}

// ---------- Admission confirmation ----------

export async function confirmAdmission(
  db: DB,
  a: Actor,
  input: { leadId: string; applicationId?: string | null; enrollmentNo?: string | null; admittedOn: Date; feeTotalPaise?: number | null },
  now = new Date(),
) {
  mustEdit(a);
  const lead = await getLeadFor(db, a, input.leadId);
  let app: Application | undefined;
  if (input.applicationId) {
    [app] = await db.select().from(applications).where(and(eq(applications.id, input.applicationId), eq(applications.leadId, lead.id)));
    if (!app) throw new ActionError("Unknown application");
  } else {
    if (!lead.course || !lead.university) throw new ActionError("Add the course and university first, or start an application");
    [app] = await db.insert(applications).values({ leadId: lead.id, university: lead.university, course: lead.course, intake: lead.intake, status: "accepted", createdBy: a.id, createdAt: now }).returning();
  }
  await db
    .update(applications)
    .set({ status: "accepted", decidedAt: app.decidedAt ?? now, admittedAt: input.admittedOn, enrollmentNo: input.enrollmentNo?.trim().slice(0, 80) || app.enrollmentNo, updatedAt: now })
    .where(eq(applications.id, app.id));
  if (input.feeTotalPaise) await db.update(leads).set({ feeTotalPaise: input.feeTotalPaise, updatedAt: now }).where(eq(leads.id, lead.id));
  const [admitted] = await db.select().from(statuses).where(and(eq(statuses.isAdmitted, true), eq(statuses.isEnrolled, false), eq(statuses.active, true))).orderBy(statuses.sort).limit(1);
  if (!admitted) throw new ActionError("There is no active Admitted stage. Turn it on in Settings, Stages.");
  const fresh = await getLeadFor(db, a, lead.id);
  if (fresh.statusKey !== admitted.key) await changeStage(db, a, lead.id, admitted.key, admitted.isClosed ? null : new Date(now.getTime() + 2 * 86_400_000), now);
  await db.insert(activities).values({ leadId: lead.id, actorId: a.id, type: "application", body: `Admission confirmed: ${app.course}, ${app.university}${input.enrollmentNo ? `, enrolment no. ${input.enrollmentNo}` : ""}`, meta: { application: app.id }, createdAt: now });
  await refreshCommission(db, lead.id, now);
  return app.id;
}

/** What is missing before an application can go to the university. */
export function readiness(app: Pick<Application, "appNo" | "deadline" | "feePaise">, docs: { status: string }[], today: string) {
  const verified = docs.filter((d) => d.status === "verified").length;
  const items = [
    { ok: docs.length > 0 && verified === docs.length, text: docs.length ? `${verified} of ${docs.length} documents verified` : "No document checklist yet" },
    { ok: docs.every((d) => d.status !== "rejected"), text: docs.some((d) => d.status === "rejected") ? `${docs.filter((d) => d.status === "rejected").length} document(s) need replacing` : "No rejected documents" },
    { ok: !app.deadline || app.deadline >= today, text: app.deadline ? (app.deadline < today ? `Deadline passed (${app.deadline})` : `Deadline ${app.deadline}`) : "No deadline set" },
  ];
  const done = items.filter((i) => i.ok).length;
  return { items, level: done === items.length ? ("ready" as const) : done === 0 ? ("not" as const) : ("partly" as const) };
}

/** Reminds the counsellor 7, 3 and 1 days before an application deadline and on the day; each once. */
export async function remindDeadlines(db: DB, now = new Date()) {
  const today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const rows = await db
    .select({ a: applications, name: leads.name, ownerId: leads.ownerId })
    .from(applications)
    .innerJoin(leads, eq(leads.id, applications.leadId))
    .where(and(inArray(applications.status, ["draft", "ready", "info_requested", "on_hold"]), isNotNull(applications.deadline), gte(applications.deadline, today)));
  let sent = 0;
  for (const { a, name, ownerId } of rows) {
    const days = Math.round((Date.parse(`${a.deadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
    const step = days <= 0 ? "0" : days <= 1 ? "1" : days <= 3 ? "3" : days <= 7 ? "7" : null;
    if (!step || a.deadlineAlerted === step || !ownerId) continue;
    // Only move forward: 7, then 3, then 1, then 0.
    if (a.deadlineAlerted && Number(a.deadlineAlerted) <= Number(step)) continue;
    const [claimed] = await db.update(applications).set({ deadlineAlerted: step }).where(and(eq(applications.id, a.id), a.deadlineAlerted ? eq(applications.deadlineAlerted, a.deadlineAlerted) : isNull(applications.deadlineAlerted))).returning({ id: applications.id });
    if (!claimed) continue;
    await notify(db, [ownerId], { type: "stage_alert", leadId: a.leadId, title: `${step === "0" ? "Deadline today" : `Deadline in ${step} day${step === "1" ? "" : "s"}`}: ${name}, ${a.university}`, body: a.nextAction ? `Next: ${a.nextAction}` : null }, now);
    sent++;
  }
  return sent;
}
