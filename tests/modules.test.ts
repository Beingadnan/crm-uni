import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { getDb, type DB } from "../src/db/index.ts";
import { applications, documentVersions, leadDocuments, leads, notifications, partnerPayouts, partnerRequests, partners, statuses, taskComments, tasks, teamMembers, teams, type TeamMember } from "../src/db/schema.ts";
import { DEFAULT_SETTINGS, DEFAULT_STATUSES, type CrmSettings } from "../src/lib/defaults.ts";
import { intakeLead } from "../src/lib/intake.ts";
import { ActionError, assertNotDoubleSave, logCall, planTeamAssign, reassign } from "../src/lib/leadActions.ts";
import { activeFor, archiveAnnouncement, createAnnouncement, readStatus, remindUnread } from "../src/lib/announcements.ts";
import { addTaskComment, createTask, createTeamTask, editTask, remindTasks, setTaskStatus } from "../src/lib/tasks.ts";
import { recordUpload, readiness, remindDeadlines, saveApplication, setApplicationStatus, setDocumentStatus } from "../src/lib/admissions.ts";
import { createPartnerRequest, decideCommission, recordPartnerPayment } from "../src/lib/commission.ts";
import { milestoneOf } from "../src/lib/partnerMilestones.ts";
import { statement } from "../src/lib/partnerPortal.ts";
import { workloadOf } from "../src/lib/members.ts";
import { actorOf, DEFAULT_ROLE_PERMISSIONS, type Actor } from "../src/lib/permissions.ts";

process.env.DATABASE_URL ??= "postgres://crm:crm@localhost:5432/crm_test";
const db: DB = await getDb();
after(async () => {
  await db.execute(sql`truncate notifications, activities, leads, team_members, teams, partners, settings restart identity cascade`);
});

const cfg: CrmSettings = structuredClone(DEFAULT_SETTINGS);
// These tests are about routing and timing, not sign-in (tests/presence.test.ts covers that).
cfg.distribution.onlySignedIn = false;
cfg.distribution.maxUncalled = 0;
const now = new Date("2026-12-21T06:00:00Z");
let phoneN = 9700000000;

beforeEach(async () => {
  await db.execute(sql`truncate task_comments, tasks, help_requests, partner_payments, partner_requests, partner_payouts, document_versions, lead_documents, applications, notifications, activities, intake_events, audit_log, leads, partners, routing_rules, settings, team_members, teams restart identity cascade`);
  for (const s of DEFAULT_STATUSES) await db.insert(statuses).values(s).onConflictDoNothing();
});

async function member(name: string, role: TeamMember["role"] = "counsellor", extra: Partial<TeamMember> = {}): Promise<Actor> {
  const [m] = await db.insert(teamMembers).values({ name, email: `${name.toLowerCase()}@x.test`, role, receivesLeads: role === "counsellor", ...extra }).returning();
  return actorOf(m, DEFAULT_ROLE_PERMISSIONS[role]);
}
async function lead(ownerId: string | null, extra: Record<string, unknown> = {}) {
  const r = await intakeLead(db, { name: "Test Student", phone: String(phoneN++), ...extra }, { source: "website", cfg, now });
  assert.ok(r.result === "created");
  await db.update(leads).set({ ownerId }).where(eq(leads.id, r.leadId));
  return r.leadId;
}

describe("module 3: calling", () => {
  test("interest and next step are kept with the call; a double tap is refused", async () => {
    const a = await member("Asha");
    const id = await lead(a.id);
    await logCall(db, a, { leadId: id, outcome: "spoke", statusKey: "interested", followUpAt: new Date(now.getTime() + 86_400_000), interest: "Highly interested", nextAction: "Send WhatsApp", note: "wants MBA" }, cfg, new Date());
    const [act] = await db.execute(sql`select meta from activities where lead_id = ${id} and type = 'call'`).then((r) => (r as unknown as { rows: { meta: Record<string, unknown> }[] }).rows);
    assert.equal(act.meta.interest, "Highly interested");
    assert.equal(act.meta.nextAction, "Send WhatsApp");
    await assert.rejects(assertNotDoubleSave(db, a, id, "spoke", "wants MBA"), ActionError);
    await assertNotDoubleSave(db, a, id, "not_answered", null); // a different result is fine
  });
});

describe("module 1/2/5: assignment", () => {
  test("workload counts open leads, and a reassignment keeps its reason", async () => {
    const owner = await member("Owner", "super_admin");
    const a = await member("Asha");
    const b = await member("Bilal");
    const l1 = await lead(a.id);
    await lead(a.id);
    const load = await workloadOf(db, [a.id, b.id]);
    assert.equal(load.get(a.id)?.open, 2);
    assert.equal(load.get(b.id), undefined);
    await reassign(db, owner, [l1], b.id, cfg, now, "Counsellor on leave");
    const [act] = await db.execute(sql`select body, meta from activities where lead_id = ${l1} and type = 'reassigned'`).then((r) => (r as unknown as { rows: { body: string; meta: Record<string, unknown> }[] }).rows);
    assert.match(act.body, /Reason: Counsellor on leave/);
    assert.equal(act.meta.reason, "Counsellor on leave");
  });
});

describe("module 8: tasks", () => {
  test("team tasks, blocked needs a reason, edits are logged, repeats make one next copy", async () => {
    const [t1] = await db.insert(teams).values({ name: "North" }).returning();
    const owner = await member("Owner", "super_admin");
    const a = await member("Asha", "counsellor", { teamId: t1.id });
    const b = await member("Bilal", "counsellor", { teamId: t1.id });
    const due = new Date(Date.now() + 3_600_000);
    const list = await createTeamTask(db, owner, t1.id, { title: "Read the new fee list", dueAt: due });
    assert.equal(list.length, 2);
    // An employee can't hand tasks to others.
    await assert.rejects(createTask(db, a, { title: "For Bilal", assigneeId: b.id, dueAt: due }), ActionError);
    const mine = list.find((t) => t.assigneeId === a.id)!;
    await assert.rejects(setTaskStatus(db, a, mine.id, "blocked"), /blocking/);
    await setTaskStatus(db, a, mine.id, "blocked", new Date(), "Waiting for the PDF");
    assert.equal((await db.select().from(tasks).where(eq(tasks.id, mine.id)))[0].blocker, "Waiting for the PDF");
    // Only the giver or a manager edits; the assignee comments.
    await assert.rejects(editTask(db, a, mine.id, { dueAt: new Date(Date.now() + 7_200_000) }), ActionError);
    await addTaskComment(db, a, mine.id, "Can I have till Friday?");
    await editTask(db, owner, mine.id, { dueAt: new Date(Date.now() + 7_200_000) });
    const notes = await db.select().from(taskComments).where(eq(taskComments.taskId, mine.id));
    assert.ok(notes.some((n) => n.body.startsWith("Changed: due")));

    const rep = await createTask(db, a, { title: "Daily report", assigneeId: a.id, dueAt: due, recurrence: "daily" });
    await setTaskStatus(db, a, rep.id, "done");
    await setTaskStatus(db, a, rep.id, "open");
    await setTaskStatus(db, a, rep.id, "done");
    const series = await db.select().from(tasks).where(eq(tasks.seriesId, rep.seriesId!));
    assert.equal(series.length, 2); // the original and one next copy, even after two "done"s
  });
});

describe("module 7: applications and documents", () => {
  test("readiness, offer task once, rejected needs a reason, old files kept", async () => {
    const a = await member("Asha");
    const id = await lead(a.id);
    const app = await saveApplication(db, a, { leadId: id, university: "Amity", course: "MBA", deadline: "2026-12-30", feePaise: 50000 });
    assert.ok(app.ref > 0);
    const [doc] = await db.insert(leadDocuments).values({ leadId: id, name: "Marksheet" }).returning();
    assert.equal(readiness(app, [doc], "2026-12-21").level, "partly");
    await assert.rejects(setDocumentStatus(db, a, doc.id, "rejected", null), /why/);
    await recordUpload(db, a, doc.id, { blobPath: "a/1.pdf", fileName: "one.pdf", mime: "application/pdf", size: 10 });
    await recordUpload(db, a, doc.id, { blobPath: "a/2.pdf", fileName: "two.pdf", mime: "application/pdf", size: 10 });
    const versions = await db.select().from(documentVersions).where(eq(documentVersions.documentId, doc.id));
    assert.equal(versions.length, 1);
    assert.equal(versions[0].blobPath, "a/1.pdf");
    await setApplicationStatus(db, a, app.id, "submitted");
    await setApplicationStatus(db, a, app.id, "accepted");
    await setApplicationStatus(db, a, app.id, "under_review");
    await setApplicationStatus(db, a, app.id, "accepted");
    const offerTasks = await db.select().from(tasks).where(eq(tasks.leadId, id));
    assert.equal(offerTasks.length, 1);
    assert.equal((await db.select().from(applications).where(eq(applications.id, app.id)))[0].feePaise, 50000);
  });
});

describe("modules 4/9: partner commission", () => {
  test("approval keeps the worked-out amount, part payments add up, duplicates refused", async () => {
    const fin = await member("Fin", "super_admin");
    const [p] = await db.insert(partners).values({ name: "Ravi", status: "active", commissionType: "flat", commissionValue: 5_000_000 }).returning();
    const id = await lead(null);
    await db.update(leads).set({ partnerId: p.id }).where(eq(leads.id, id));
    const [o] = await db.insert(partnerPayouts).values({ partnerId: p.id, leadId: id, amountPaise: 5_000_000, calculatedPaise: 5_000_000 }).returning();
    await assert.rejects(recordPartnerPayment(db, fin, { payoutId: o.id, amountPaise: 100, method: "UPI", reference: "x", paidOn: "2026-12-21", status: "paid" }), /Approve/);
    await assert.rejects(decideCommission(db, fin, o.id, "approved", { amountPaise: 4_000_000 }), /why/);
    await decideCommission(db, fin, o.id, "approved", { amountPaise: 4_000_000, reason: "Agreed discount" });
    const [ap] = await db.select().from(partnerPayouts).where(eq(partnerPayouts.id, o.id));
    assert.equal(ap.calculatedPaise, 5_000_000);
    assert.equal(ap.amountPaise, 4_000_000);
    const r1 = await recordPartnerPayment(db, fin, { payoutId: o.id, amountPaise: 1_500_000, method: "UPI", reference: "UTR1", paidOn: "2026-12-21", status: "paid" });
    assert.equal(r1.fullyPaid, false);
    await assert.rejects(recordPartnerPayment(db, fin, { payoutId: o.id, amountPaise: 1_000, method: "UPI", reference: "UTR1", paidOn: "2026-12-21", status: "paid" }), /already/);
    await recordPartnerPayment(db, fin, { payoutId: o.id, amountPaise: 2_500_000, method: "UPI", reference: "UTR2", paidOn: "2026-12-22", status: "failed" });
    await assert.rejects(recordPartnerPayment(db, fin, { payoutId: o.id, amountPaise: 3_000_000, method: "UPI", reference: "UTR3", paidOn: "2026-12-22", status: "paid" }), /left to pay/);
    const r2 = await recordPartnerPayment(db, fin, { payoutId: o.id, amountPaise: 2_500_000, method: "UPI", reference: "UTR3", paidOn: "2026-12-22", status: "paid" });
    assert.equal(r2.fullyPaid, true);
    assert.equal((await db.select().from(partnerPayouts).where(eq(partnerPayouts.id, o.id)))[0].status, "paid");
    const [pay] = await db.execute(sql`select count(*)::int as n from partner_payments where payout_id = ${o.id}`).then((r) => (r as unknown as { rows: { n: number }[] }).rows);
    assert.equal(pay.n, 3);

    const s = statement([{ ...ap, status: "paid" }], [{ status: "paid", amountPaise: 1_500_000, paidOn: "2026-12-21" }, { status: "failed", amountPaise: 2_500_000, paidOn: "2026-12-22" }, { status: "paid", amountPaise: 2_500_000, paidOn: "2026-12-22" }], "2026-12-01", "2026-12-31");
    assert.equal(s.paid, 4_000_000);
    assert.equal(s.closing, s.opening + s.approved - s.paid);
  });

  test("partners only raise requests about their own students; milestones hide internal stages", async () => {
    const [p1] = await db.insert(partners).values({ name: "One", status: "active" }).returning();
    const [p2] = await db.insert(partners).values({ name: "Two", status: "active" }).returning();
    const [login] = await db.insert(teamMembers).values({ name: "One", email: "one@x.test", role: "partner", partnerId: p1.id, receivesLeads: false }).returning();
    const me = actorOf(login, DEFAULT_ROLE_PERMISSIONS.partner);
    const other = await lead(null);
    await db.update(leads).set({ partnerId: p2.id }).where(eq(leads.id, other));
    await assert.rejects(createPartnerRequest(db, me, { kind: "Other", note: "Where is this student?", leadId: other }), /your students/);
    const r = await createPartnerRequest(db, me, { kind: "Payment not received", note: "Paid last month?" });
    assert.ok(r.ref > 0);
    assert.equal((await db.select().from(partnerRequests)).length, 1);
    const sts = new Map(DEFAULT_STATUSES.map((s) => [s.key, s]));
    assert.equal(milestoneOf(sts.get("new_enquiry")).step, 0);
    assert.equal(milestoneOf(sts.get("application_submitted")).step, 4);
    assert.equal(milestoneOf(sts.get("admitted")).step, 6);
    assert.equal(milestoneOf(sts.get("not_interested")).closed, "Not converted");
    void notifications;
  });
});

describe("module 12: holidays", () => {
  test("a holiday is a day off for shifts and the SLA clock", async () => {
    const { setHolidays, onShift, shiftMinutesBetween, nextMorning } = await import("../src/lib/time.ts");
    const shift = { workStart: "10:00", workEnd: "18:00", workDays: [1, 2, 3, 4, 5, 6] };
    const mon = new Date("2026-12-21T06:30:00Z"); // Monday 12:00 IST
    try {
      setHolidays(["2026-12-21"]);
      assert.equal(onShift(shift, mon), false);
      assert.equal(shiftMinutesBetween(shift, new Date("2026-12-21T04:30:00Z"), new Date("2026-12-21T12:30:00Z")), 0);
      assert.equal(nextMorning(shift, new Date("2026-12-20T06:30:00Z")).toISOString(), "2026-12-22T04:30:00.000Z"); // Sunday → skips the Monday holiday
    } finally {
      setHolidays([]);
    }
    assert.equal(onShift(shift, mon), true);
  });
});

describe("gaps: team sharing, announcements, escalation, deadlines", () => {
  test("sharing across a team goes to the least busy, skipping people who are off", async () => {
    const [t1] = await db.insert(teams).values({ name: "North" }).returning();
    const owner = await member("Owner", "super_admin");
    const a = await member("Asha", "counsellor", { teamId: t1.id });
    const b = await member("Bilal", "counsellor", { teamId: t1.id });
    await member("Chetan", "counsellor", { teamId: t1.id, receivesLeads: false });
    await lead(a.id);
    await lead(a.id);
    const ids = [await lead(null), await lead(null), await lead(null), await lead(null)];
    const r = await planTeamAssign(db, owner, ids, t1.id);
    assert.deepEqual(r.excluded, ["Chetan"]);
    assert.equal(r.plan.get(b.id)!.length, 3);
    assert.equal(r.plan.get(a.id)!.length, 1);
    await assert.rejects(planTeamAssign(db, a, ids, t1.id), ActionError);
  });

  test("an announcement reaches its team, shows until it expires, and reminds only the unread", async () => {
    const [t1] = await db.insert(teams).values({ name: "North" }).returning();
    const owner = await member("Owner", "super_admin");
    const a = await member("Asha", "counsellor", { teamId: t1.id });
    const b = await member("Bilal", "counsellor", { teamId: t1.id });
    const other = await member("Zoya", "counsellor");
    const row = await createAnnouncement(db, owner, { teamId: t1.id, title: "New fee list", body: "Read it", priority: "important", expiresAt: new Date(now.getTime() + 86_400_000) }, now);
    assert.equal((await activeFor(db, { id: a.id, teamId: t1.id }, now)).length, 1);
    assert.equal((await activeFor(db, { id: other.id, teamId: null }, now)).length, 0);
    assert.equal((await activeFor(db, { id: a.id, teamId: t1.id }, new Date(now.getTime() + 2 * 86_400_000))).length, 0);
    await db.update(notifications).set({ readAt: now }).where(eq(notifications.memberId, a.id));
    const st = (await readStatus(db, [row.id])).get(row.id)!;
    assert.equal(st.read, 1);
    assert.deepEqual(st.unread, ["Bilal"]);
    assert.equal(await remindUnread(db, owner, row.id, now), 1);
    assert.equal((await db.select().from(notifications).where(eq(notifications.memberId, b.id))).length, 2);
    await assert.rejects(remindUnread(db, a, row.id, now), ActionError);
    await archiveAnnouncement(db, owner, row.id, now);
    assert.equal((await activeFor(db, { id: a.id, teamId: t1.id }, now)).length, 0);
  });

  test("a task still open 3 hours after its deadline tells the giver once", async () => {
    const owner = await member("Owner", "super_admin");
    const a = await member("Asha");
    const t = await createTask(db, owner, { title: "Send the fee PDF", assigneeId: a.id, dueAt: now }, now);
    const later = new Date(now.getTime() + 4 * 3_600_000);
    await remindTasks(db, later);
    await remindTasks(db, later);
    const notes = await db.select().from(notifications).where(eq(notifications.memberId, owner.id));
    assert.equal(notes.filter((n) => n.title.includes("overdue")).length, 1);
    assert.ok((await db.select().from(tasks).where(eq(tasks.id, t.id)))[0].escalatedAt);
  });

  test("application deadline reminders go out at 7, 3, 1 days and on the day, once each", async () => {
    const owner = await member("Owner", "super_admin");
    const a = await member("Asha");
    const id = await lead(a.id);
    const day = (n: number) => new Date(Date.parse("2026-12-21T06:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
    await saveApplication(db, owner, { leadId: id, university: "Test University", course: "Online MBA", deadline: day(7) }, now);
    const sent: number[] = [];
    for (const d of [0, 0, 2, 4, 5, 6, 7, 8]) sent.push(await remindDeadlines(db, new Date(now.getTime() + d * 86_400_000)));
    assert.deepEqual(sent, [1, 0, 0, 1, 0, 1, 1, 0]);
    const titles = (await db.select().from(notifications).where(eq(notifications.memberId, a.id))).map((n) => n.title).filter((t) => t.startsWith("Deadline"));
    assert.equal(titles.length, 4);
  });
});
