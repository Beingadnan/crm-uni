"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { applications, appointments, automations, courses, leadDocuments, notificationEnum, statuses, teamMembers } from "@/db/schema";
import {
  addDocument,
  bookAppointment,
  confirmAdmission,
  saveApplication,
  setApplicationStatus,
  setAppointmentStatus,
  setDocumentStatus,
} from "@/lib/admissions";
import { createChecklist } from "@/lib/automations";
import { dismissDuplicate, mergeLeads } from "@/lib/duplicates";
import { fromLocalInput } from "@/lib/format";
import { ActionError, getLeadFor } from "@/lib/leadActions";
import { ALWAYS_ON } from "@/lib/notify";
import { can } from "@/lib/permissions";
import { requireMember, requirePerm } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";
import { audit, run, str, type ActionState } from "./common";

const uuid = (v: string) => z.uuid().safeParse(v).success;
const rupees = (v: string) => {
  const t = v.replace(/[,₹\s]/g, "");
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 1e8) throw new ActionError("Check the amount");
  return Math.round(n * 100);
};
const touch = (leadId: string) => revalidatePath(`/leads/${leadId}`);

/* ---------- Courses and fees ---------- */

export async function saveCourseAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requirePerm("settings.manage");
  return run(async () => {
    const id = str(f, "id");
    if (f.get("delete") === "1" && uuid(id)) {
      await db.update(courses).set({ active: false, updatedAt: new Date() }).where(eq(courses.id, id));
      await audit(db, me, "course.archive", "course", id);
      revalidatePath("/settings");
      return "Course archived";
    }
    const name = str(f, "name").slice(0, 160);
    const university = str(f, "university").slice(0, 120);
    if (!name || !university) throw new ActionError("Name the course and its university");
    const labels = f.getAll("instLabel").map(String);
    const amounts = f.getAll("instAmount").map(String);
    const installments = labels
      .map((label, i) => ({ label: label.trim().slice(0, 60), amountPaise: rupees(amounts[i] ?? "") ?? 0 }))
      .filter((x) => x.label && x.amountPaise > 0)
      .slice(0, 12);
    const duration = Number(str(f, "durationMonths"));
    const data = {
      name,
      university,
      department: str(f, "department").slice(0, 80) || null,
      level: str(f, "level").slice(0, 40) || null,
      campus: str(f, "campus").slice(0, 80) || null,
      durationMonths: Number.isInteger(duration) && duration > 0 && duration < 120 ? duration : null,
      feeTotalPaise: rupees(str(f, "feeTotal")),
      installments,
      feeNote: str(f, "feeNote").slice(0, 300) || null,
      documents: f.getAll("documents").map(String).map((d) => d.trim().slice(0, 120)).filter(Boolean).slice(0, 30),
      active: f.get("active") !== "off",
      updatedAt: new Date(),
    };
    try {
      if (uuid(id)) await db.update(courses).set(data).where(eq(courses.id, id));
      else await db.insert(courses).values(data);
    } catch (e) {
      if (String((e as { cause?: { code?: string } })?.cause?.code ?? "") === "23505" || String(e).includes("courses_uni_name_uq")) throw new ActionError("That course already exists at this university");
      throw e;
    }
    await audit(db, me, id ? "course.update" : "course.create", "course", id || null, { name, university, feeTotalPaise: data.feeTotalPaise });
    revalidatePath("/settings");
    return id ? "Course saved" : "Course added";
  });
}

/* ---------- Applications ---------- */

export async function saveApplicationAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const leadId = str(f, "leadId");
    const courseId = str(f, "courseId");
    await saveApplication(db, me, {
      id: uuid(str(f, "id")) ? str(f, "id") : undefined,
      leadId,
      courseId: uuid(courseId) ? courseId : null,
      university: str(f, "university"),
      course: str(f, "course"),
      intake: str(f, "intake"),
      campus: str(f, "campus"),
      appNo: str(f, "appNo"),
      notes: str(f, "notes"),
      deadline: str(f, "deadline") || null,
      feePaise: str(f, "fee") ? Math.round(Number(str(f, "fee").replace(/[^\d.]/g, "")) * 100) || null : null,
      nextAction: str(f, "nextAction") || null,
      offerType: str(f, "offerType") || null,
      offerDeadline: str(f, "offerDeadline") || null,
      studentDecision: str(f, "studentDecision") || null,
    });
    touch(leadId);
    revalidatePath("/applications");
    return str(f, "id") ? "Application saved" : "Application started";
  });
}

export async function applicationStatusAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const st = z.enum(["draft", "ready", "submitted", "under_review", "info_requested", "on_hold", "accepted", "rejected", "withdrawn"]).safeParse(str(f, "status"));
    if (!st.success || !uuid(str(f, "id"))) throw new ActionError("Unknown status");
    const row = await setApplicationStatus(db, me, str(f, "id"), st.data);
    touch(row.leadId);
    revalidatePath("/applications");
    return "Application updated";
  });
}

/* ---------- Documents ---------- */

export async function checklistAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (!can(me, "leads.edit")) throw new ActionError("Your role can't change students");
    const lead = await getLeadFor(db, me, str(f, "leadId"));
    const n = await createChecklist(db, lead, await getSettings(db), me.id);
    touch(lead.id);
    return n ? `${n} documents added to the checklist` : "The checklist already has everything";
  });
}

export async function addDocumentAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const d = await addDocument(db, me, str(f, "leadId"), str(f, "name"));
    touch(d.leadId);
    return "Added";
  });
}

export async function documentStatusAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const st = z.enum(["pending", "received", "verified", "rejected"]).safeParse(str(f, "status"));
    const id = str(f, "id");
    if (!st.success || !uuid(id)) throw new ActionError("Unknown document");
    const [doc] = await db.select({ leadId: leadDocuments.leadId }).from(leadDocuments).where(eq(leadDocuments.id, id));
    await setDocumentStatus(db, me, id, st.data, str(f, "note") || null);
    if (doc) touch(doc.leadId);
    return st.data === "verified" ? "Verified" : st.data === "rejected" ? "Marked as rejected" : "Updated";
  });
}

/* ---------- Appointments ---------- */

export async function bookAppointmentAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const at = fromLocalInput(str(f, "startsAt"));
    if (!at) throw new ActionError("Pick a date and time");
    const leadId = str(f, "leadId");
    await bookAppointment(db, me, {
      leadId,
      ownerId: uuid(str(f, "ownerId")) ? str(f, "ownerId") : null,
      startsAt: at,
      durationMin: Number(str(f, "durationMin")) || 30,
      kind: str(f, "kind"),
      note: str(f, "note"),
    });
    touch(leadId);
    revalidatePath("/calendar");
    return "Booked";
  });
}

export async function appointmentStatusAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const st = z.enum(["scheduled", "done", "cancelled", "no_show"]).safeParse(str(f, "status"));
    const id = str(f, "id");
    if (!st.success || !uuid(id)) throw new ActionError("Unknown appointment");
    const [ap] = await db.select({ leadId: appointments.leadId }).from(appointments).where(eq(appointments.id, id));
    await setAppointmentStatus(db, me, id, st.data);
    if (ap) touch(ap.leadId);
    revalidatePath("/calendar");
    return "Updated";
  });
}

/* ---------- Admission confirmation ---------- */

export async function confirmAdmissionAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const leadId = str(f, "leadId");
    const day = str(f, "admittedOn");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new ActionError("Pick the admission date");
    await confirmAdmission(db, me, {
      leadId,
      applicationId: uuid(str(f, "applicationId")) ? str(f, "applicationId") : null,
      enrollmentNo: str(f, "enrollmentNo"),
      admittedOn: new Date(`${day}T12:00:00+05:30`),
      feeTotalPaise: rupees(str(f, "feeTotal")),
    });
    touch(leadId);
    revalidatePath("/admissions");
    return "Admission confirmed";
  });
}

/* ---------- Duplicates ---------- */

export async function mergeAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  let go: string | null = null;
  const res = await run(async () => {
    const keep = str(f, "keep");
    const drop = str(f, "drop");
    if (!uuid(keep) || !uuid(drop)) throw new ActionError("Pick two leads");
    go = await mergeLeads(db, me, keep, drop);
    revalidatePath("/leads/duplicates");
    return "Merged";
  });
  if (go && f.get("open") === "1") redirect(`/leads/${go}`);
  return res;
}

export async function dismissDuplicateAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    await dismissDuplicate(db, me, str(f, "a"), str(f, "b"));
    revalidatePath("/leads/duplicates");
    return "Marked as different students";
  });
}

/* ---------- Notification settings ---------- */

export async function notificationPrefsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember({ partner: true });
  return run(async () => {
    const on = new Set(f.getAll("on").map(String));
    const mute = notificationEnum.enumValues.filter((t) => !ALWAYS_ON.includes(t) && !on.has(t));
    await db.update(teamMembers).set({ notifyMute: mute }).where(eq(teamMembers.id, me.id));
    revalidatePath("/notifications");
    return "Notification settings saved";
  });
}

/* ---------- Automations ---------- */

const condSchema = z.object({
  field: z.enum(["source", "course", "university", "state", "city", "campaign", "priority", "stage", "has_partner"]),
  op: z.enum(["in", "not_in", "is"]),
  values: z.array(z.string().max(120)).max(30),
});
const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("notify"), to: z.enum(["owner", "supervisors", "finance", "admins", "admissions", "member"]), memberId: z.string().optional(), message: z.string().max(200) }),
  z.object({ type: z.literal("follow_up"), inHours: z.coerce.number().min(0).max(24 * 60), note: z.string().max(300).optional() }),
  z.object({ type: z.literal("set_priority"), priority: z.enum(["urgent", "high", "medium", "low"]) }),
  z.object({ type: z.literal("change_stage"), stageKey: z.string().max(60) }),
  z.object({ type: z.literal("reassign"), memberId: z.string().optional() }),
  z.object({ type: z.literal("add_note"), text: z.string().min(1).max(1000) }),
  z.object({ type: z.literal("create_checklist") }),
  z.object({ type: z.literal("book_appointment"), inHours: z.coerce.number().min(1).max(24 * 30), kind: z.string().max(40) }),
]);
const automationSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1, "Give it a name").max(100),
  enabled: z.boolean(),
  trigger: z.enum(["lead_created", "lead_assigned", "stage_changed", "lead_untouched", "follow_up_overdue", "payment_recorded", "documents_complete", "application_submitted"]),
  triggerConfig: z.object({ stageKey: z.string().max(60).optional(), minutes: z.coerce.number().int().min(1).max(60 * 24 * 30).optional() }),
  conditions: z.array(condSchema).max(10),
  actions: z.array(actionSchema).min(1, "Add at least one action").max(10),
});

export async function saveAutomationAction(input: z.input<typeof automationSchema>): Promise<ActionState & { id?: string }> {
  const { me, db } = await requirePerm("settings.manage");
  let savedId: string | undefined;
  const res = await run(async () => {
    const v = automationSchema.safeParse(input);
    if (!v.success) throw new ActionError(v.error.issues[0]?.message ?? "Check the automation");
    const d = v.data;
    const keys = new Set((await db.select({ key: statuses.key }).from(statuses)).map((s) => s.key));
    if (d.trigger === "stage_changed" && (!d.triggerConfig.stageKey || !keys.has(d.triggerConfig.stageKey))) throw new ActionError("Pick the stage");
    if ((d.trigger === "lead_untouched" || d.trigger === "follow_up_overdue") && !d.triggerConfig.minutes) throw new ActionError("Say after how long");
    for (const a of d.actions) {
      if (a.type === "change_stage" && !keys.has(a.stageKey)) throw new ActionError("Pick the stage to move to");
      if ((a.type === "reassign" || (a.type === "notify" && a.to === "member")) && a.memberId && !uuid(a.memberId)) throw new ActionError("Pick the person");
      if (a.type === "notify" && a.to === "member" && !a.memberId) throw new ActionError("Pick who to notify");
    }
    const data = {
      name: d.name,
      enabled: d.enabled,
      trigger: d.trigger,
      triggerConfig: d.trigger === "stage_changed" ? { stageKey: d.triggerConfig.stageKey } : d.trigger === "lead_untouched" || d.trigger === "follow_up_overdue" ? { minutes: d.triggerConfig.minutes } : {},
      conditions: d.conditions.map((c) => ({ ...c, values: c.values.map((x) => x.trim()).filter(Boolean) })),
      actions: d.actions,
      updatedAt: new Date(),
    };
    if (d.id && uuid(d.id)) {
      await db.update(automations).set(data).where(eq(automations.id, d.id));
      savedId = d.id;
    } else {
      const [row] = await db.insert(automations).values({ ...data, createdBy: me.id }).returning({ id: automations.id });
      savedId = row.id;
    }
    await audit(db, me, d.id ? "automation.update" : "automation.create", "automation", savedId, { name: d.name, trigger: d.trigger, enabled: d.enabled });
    revalidatePath("/automation");
    return "Automation saved";
  });
  return { ...res, id: savedId };
}

export async function toggleAutomationAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requirePerm("settings.manage");
  return run(async () => {
    const id = str(f, "id");
    if (!uuid(id)) throw new ActionError("Unknown automation");
    if (f.get("delete") === "1") {
      await db.delete(automations).where(eq(automations.id, id));
      await audit(db, me, "automation.delete", "automation", id);
      revalidatePath("/automation");
      return "Automation removed";
    }
    const on = str(f, "enabled") === "on";
    await db.update(automations).set({ enabled: on, ...(on ? { lastError: null } : {}), updatedAt: new Date() }).where(eq(automations.id, id));
    await audit(db, me, on ? "automation.on" : "automation.off", "automation", id);
    revalidatePath("/automation");
    return on ? "Turned on" : "Turned off";
  });
}

/** Counts for the menu: applications waiting for a decision. Kept here so pages share one query. */
export async function openApplicationCount() {
  const { db } = await requireMember();
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(applications).where(and(sql`${applications.status} in ('draft','submitted','under_review')`));
  return n;
}
