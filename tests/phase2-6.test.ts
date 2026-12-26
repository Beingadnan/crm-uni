import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { getDb, type DB } from "../src/db/index.ts";
import {
  activities,
  appointments,
  applications,
  automationRuns,
  automations,
  courses,
  leadDocuments,
  leads,
  notifications,
  statuses,
  teamMembers,
  teams,
  type TeamMember,
} from "../src/db/schema.ts";
import { addDocument, bookAppointment, confirmAdmission, saveApplication, setApplicationStatus, setDocumentStatus } from "../src/lib/admissions.ts";
import { fireEvent, runTimedAutomations } from "../src/lib/automations.ts";
import { DEFAULT_SETTINGS, DEFAULT_STATUSES, type CrmSettings } from "../src/lib/defaults.ts";
import { mergeLeads, possibleDuplicates } from "../src/lib/duplicates.ts";
import { intakeLead } from "../src/lib/intake.ts";
import { ActionError, changeStage, logCall } from "../src/lib/leadActions.ts";
import { notify } from "../src/lib/notify.ts";
import { actorOf, type Actor } from "../src/lib/permissions.ts";
import { istAt } from "../src/lib/time.ts";
import { runTick } from "../src/lib/tick.ts";

process.env.DATABASE_URL ??= "postgres://crm:crm@localhost:5432/crm_test";
let db: DB;
const base: CrmSettings = structuredClone(DEFAULT_SETTINGS);
base.distribution.onlySignedIn = false;
base.distribution.maxUncalled = 0; // these tests check the modes, not the per-person limit
const MON_11 = istAt(new Date("2026-12-21T06:00:00Z"), 11 * 60);
const shift = { workStart: "00:00", workEnd: "23:59", workDays: [0, 1, 2, 3, 4, 5, 6] };

async function reset() {
  db ??= await getDb();
  await db.execute(
    sql`truncate automation_runs, automations, duplicate_dismissals, appointments, lead_documents, applications, courses, partner_payouts, payments, partners, notifications, activities, intake_events, audit_log, imports, leads, routing_rules, settings, team_members, teams restart identity cascade`,
  );
  await db.execute(sql`delete from statuses`);
  for (const s of DEFAULT_STATUSES) await db.insert(statuses).values(s);
}
async function member(name: string, extra: Partial<TeamMember> = {}): Promise<Actor> {
  const [m] = await db.insert(teamMembers).values({ name, email: `${name.toLowerCase()}@example.test`, role: "counsellor", ...shift, ...extra }).returning();
  return actorOf(m);
}
let phoneN = 9100000000;
const lead = (extra: Record<string, unknown> = {}) => ({ name: "Test Lead", phone: String(phoneN++), course: "Online MBA", university: "Amity", ...extra });
const add = async (cfg: CrmSettings, extra: Record<string, unknown> = {}, now = MON_11) => {
  const r = await intakeLead(db, lead(extra), { source: "meta", cfg, now });
  assert.ok(r.result === "created" || r.result === "repeat");
  return r.leadId;
};
const owners = async () => {
  const rows = await db.select({ o: leads.ownerId }).from(leads);
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.o ?? "none", (by.get(r.o ?? "none") ?? 0) + 1);
  return by;
};

beforeEach(reset);
after(reset);

describe("distribution modes and limits", () => {
  test("weighted turns share in proportion to weight", async () => {
    const a = await member("Asha", { weight: 2 });
    const b = await member("Bilal", { weight: 1 });
    const cfg = { ...base, distribution: { ...base.distribution, mode: "weighted" as const } };
    for (let i = 0; i < 30; i++) await add(cfg, {}, new Date(MON_11.getTime() + i * 60_000));
    const by = await owners();
    assert.equal(by.get(a.id), 20);
    assert.equal(by.get(b.id), 10);
  });

  test("max open leads, then backup people, then waiting", async () => {
    const a = await member("Asha", { maxOpen: 2 });
    const backup = await member("Boss", { role: "admin", receivesLeads: false });
    const cfg = { ...base, distribution: { ...base.distribution, fallbackIds: [backup.id] } };
    for (let i = 0; i < 4; i++) await add(cfg, {}, new Date(MON_11.getTime() + i * 60_000));
    const by = await owners();
    assert.equal(by.get(a.id), 2);
    assert.equal(by.get(backup.id), 2);
    const none = { ...base };
    await add(none);
    assert.equal((await owners()).get("none"), 1);
  });

  test("rules by state reach a whole team; random still picks someone eligible", async () => {
    const [t] = await db.insert(teams).values({ name: "UP team", branch: "Lucknow" }).returning();
    const up = await member("Upasna", { teamId: t.id });
    await member("Other");
    await db.execute(sql`insert into routing_rules (name, match, team_ids) values ('UP', '{"state":["Uttar Pradesh"]}', ${sql.raw(`'{${t.id}}'`)})`);
    for (let i = 0; i < 3; i++) await add(base, { state: "Uttar Pradesh" });
    assert.equal((await owners()).get(up.id), 3);
    const cfg = { ...base, distribution: { ...base.distribution, mode: "random" as const } };
    const id = await add(cfg, { state: "Delhi" });
    const [l] = await db.select().from(leads).where(eq(leads.id, id));
    assert.ok(l.ownerId);
  });

  test("performance mode favours the better converter but still shares", async () => {
    const good = await member("Good");
    const meh = await member("Meh");
    // History: Good admitted 3 of 5, Meh 0 of 5.
    for (let i = 0; i < 10; i++) {
      await db.insert(leads).values({ name: `H${i}`, phone: String(9300000000 + i), source: "meta", ownerId: i < 5 ? good.id : meh.id, assignedAt: new Date(MON_11.getTime() - 5 * 86_400_000), statusKey: i < 3 ? "admitted" : "contacted" });
    }
    const cfg = { ...base, distribution: { ...base.distribution, mode: "performance" as const } };
    for (let i = 0; i < 12; i++) await add(cfg, {}, new Date(MON_11.getTime() + i * 60_000));
    const rows = await db.select({ o: leads.ownerId }).from(leads).where(sql`${leads.name} = 'Test Lead'`);
    const g = rows.filter((r) => r.o === good.id).length;
    assert.ok(g > 6 && g < 12, `good got ${g}`);
  });
});

describe("duplicates", () => {
  test("same email: flagged by default, merged at intake when the setting is on", async () => {
    await member("Asha");
    await add(base, { email: "riya@example.test", phone: "9811111111" });
    await add(base, { email: "Riya@example.test", phone: "9822222222" });
    assert.equal((await db.select().from(leads)).length, 2);
    const pairs = await possibleDuplicates(db, base);
    assert.equal(pairs.length, 1);
    assert.deepEqual(pairs[0].reasons, ["Same email", "Same name and course or city"]);
    const cfg = { ...base, duplicates: { mergeOnEmail: true, flagSameName: true } };
    const r = await intakeLead(db, lead({ email: "riya@example.test", phone: "9833333333" }), { source: "website", cfg, now: MON_11 });
    assert.equal(r.result, "repeat");
  });

  test("merge keeps history, fills blanks, keeps both numbers and the further stage", async () => {
    const admin = await member("Admin", { role: "admin", receivesLeads: false });
    const c = await member("Asha");
    const keep = await add(base, { email: null, city: null, phone: "9811111111" });
    const drop = await add(base, { email: "x@example.test", city: "Pune", phone: "9822222222" });
    await logCall(db, c, { leadId: drop, outcome: "spoke", note: "Talked about the course", statusKey: "interested", followUpAt: new Date(MON_11.getTime() + 86_400_000) }, base, MON_11);
    await assert.rejects(mergeLeads(db, c, keep, drop), ActionError); // counsellors can't merge
    await mergeLeads(db, admin, keep, drop);
    const all = await db.select().from(leads);
    assert.equal(all.length, 1);
    const k = all[0];
    assert.equal(k.email, "x@example.test");
    assert.equal(k.city, "Pune");
    assert.equal(k.whatsapp, "9822222222");
    assert.equal(k.statusKey, "interested");
    assert.equal(k.enquiryCount, 2);
    const acts = await db.select().from(activities).where(eq(activities.leadId, keep));
    assert.ok(acts.some((x) => x.type === "call"));
    assert.ok(acts.some((x) => x.type === "merged"));
  });
});

describe("stage rules", () => {
  test("required fields and allowed-from block a move with a clear message", async () => {
    const c = await member("Asha");
    const id = await add(base, { email: null });
    await db.update(statuses).set({ requiredFields: ["email"] }).where(eq(statuses.key, "interested"));
    await db.update(statuses).set({ allowedFrom: ["documents_verified"] }).where(eq(statuses.key, "admission_fee_pending"));
    await assert.rejects(changeStage(db, c, id, "interested", new Date(MON_11.getTime() + 86_400_000), MON_11), /Fill Email/);
    await db.update(leads).set({ email: "a@example.test" }).where(eq(leads.id, id));
    await changeStage(db, c, id, "interested", new Date(MON_11.getTime() + 86_400_000), MON_11);
    await assert.rejects(changeStage(db, c, id, "admission_fee_pending", null, MON_11), /can't move from Interested/);
  });
});

describe("automations", () => {
  test("stage change runs actions, failures are logged once and admins told", async () => {
    const admin = await member("Admin", { role: "admin", receivesLeads: false });
    const fin = await member("Fin", { role: "finance", receivesLeads: false });
    const c = await member("Asha");
    const id = await add(base);
    await db.insert(automations).values({
      name: "Docs",
      trigger: "stage_changed",
      triggerConfig: { stageKey: "documents_pending" },
      conditions: [{ field: "course", op: "in", values: ["online mba"] }],
      actions: [{ type: "create_checklist" }, { type: "notify", to: "finance", message: "{name} needs documents" }],
    });
    await db.insert(automations).values({ name: "Broken", trigger: "stage_changed", triggerConfig: { stageKey: "documents_pending" }, actions: [{ type: "change_stage", stageKey: "gone" }] });
    await changeStage(db, c, id, "documents_pending", new Date(MON_11.getTime() + 86_400_000), MON_11);
    const docs = await db.select().from(leadDocuments).where(eq(leadDocuments.leadId, id));
    assert.equal(docs.length, base.documentTypes.length);
    const finN = await db.select().from(notifications).where(eq(notifications.memberId, fin.id));
    assert.equal(finN[0].title, "Test Lead needs documents");
    const runs = await db.select().from(automationRuns);
    assert.deepEqual(runs.map((r) => r.status).sort(), ["failed", "ok"]);
    const adminN = await db.select().from(notifications).where(eq(notifications.memberId, admin.id));
    assert.ok(adminN.some((n) => n.title === "Automation failed: Broken"));
    // The stage change itself was kept.
    const [l] = await db.select().from(leads).where(eq(leads.id, id));
    assert.equal(l.statusKey, "documents_pending");
  });

  test("timed rules fire once per overdue follow-up; muted notifications are skipped", async () => {
    const c = await member("Asha");
    const lead1 = await add(base);
    const due = new Date(MON_11.getTime() - 3 * 3_600_000);
    await db.update(leads).set({ nextFollowUpAt: due }).where(eq(leads.id, lead1));
    await db.insert(automations).values({ name: "Overdue", trigger: "follow_up_overdue", triggerConfig: { minutes: 60 }, actions: [{ type: "set_priority", priority: "high" }, { type: "notify", to: "owner", message: "Overdue: {name}" }] });
    assert.equal(await runTimedAutomations(db, base, MON_11), 1);
    assert.equal(await runTimedAutomations(db, base, MON_11), 0);
    const [l] = await db.select().from(leads).where(eq(leads.id, lead1));
    assert.equal(l.priority, "high");
    await db.update(teamMembers).set({ notifyMute: ["automation"] }).where(eq(teamMembers.id, c.id));
    const before = (await db.select().from(notifications).where(eq(notifications.memberId, c.id))).length;
    await notify(db, [c.id], { type: "automation", title: "x" });
    await notify(db, [c.id], { type: "assigned", title: "always" });
    assert.equal((await db.select().from(notifications).where(eq(notifications.memberId, c.id))).length, before + 1);
  });

  test("events don't loop forever", async () => {
    const c = await member("Asha");
    const id = await add(base);
    await db.insert(automations).values({ name: "A", trigger: "stage_changed", triggerConfig: { stageKey: "contacted" }, actions: [{ type: "change_stage", stageKey: "interested" }] });
    await db.insert(automations).values({ name: "B", trigger: "stage_changed", triggerConfig: { stageKey: "interested" }, actions: [{ type: "change_stage", stageKey: "contacted" }] });
    await fireEvent(db, "stage_changed", id, { cfg: base, stageKey: "contacted", now: MON_11 });
    const runs = await db.select().from(automationRuns);
    assert.ok(runs.length <= 3, `ran ${runs.length} times`);
    void c;
  });
});

describe("admissions", () => {
  test("application → submitted → documents verified → admission confirmed", async () => {
    const fin = await member("Fin", { role: "finance", receivesLeads: false });
    const c = await member("Asha");
    const [course] = await db.insert(courses).values({ name: "Online MBA", university: "Amity", feeTotalPaise: 17_500_000, documents: ["Graduation marksheet", "Photo ID"] }).returning();
    const id = await add(base);
    const app = await saveApplication(db, c, { leadId: id, courseId: course.id, university: "", course: "" }, MON_11);
    let [l] = await db.select().from(leads).where(eq(leads.id, id));
    assert.equal(l.statusKey, "application_started");
    assert.equal(l.feeTotalPaise, 17_500_000);
    await setApplicationStatus(db, c, app.id, "submitted", MON_11);
    [l] = await db.select().from(leads).where(eq(leads.id, id));
    assert.equal(l.statusKey, "application_submitted");
    const d1 = await addDocument(db, c, id, "Graduation marksheet");
    const d2 = await addDocument(db, c, id, "Photo ID");
    await assert.rejects(addDocument(db, c, id, "photo id"), /already/);
    await setDocumentStatus(db, c, d1.id, "verified", null, MON_11);
    await setDocumentStatus(db, c, d2.id, "verified", null, MON_11);
    [l] = await db.select().from(leads).where(eq(leads.id, id));
    assert.equal(l.statusKey, "documents_verified");
    await confirmAdmission(db, c, { leadId: id, applicationId: app.id, enrollmentNo: "AMI-123", admittedOn: MON_11 }, MON_11);
    [l] = await db.select().from(leads).where(eq(leads.id, id));
    assert.equal(l.statusKey, "admitted");
    const [a2] = await db.select().from(applications).where(eq(applications.id, app.id));
    assert.equal(a2.status, "accepted");
    assert.equal(a2.enrollmentNo, "AMI-123");
    void fin;
  });

  test("booking counselling moves the stage and the tick reminds 30 minutes before", async () => {
    const c = await member("Asha");
    const id = await add(base);
    const at = new Date(MON_11.getTime() + 2 * 3_600_000);
    await bookAppointment(db, c, { leadId: id, startsAt: at, durationMin: 30, kind: "counselling" }, MON_11);
    const [l] = await db.select().from(leads).where(eq(leads.id, id));
    assert.equal(l.statusKey, "counselling_scheduled");
    assert.deepEqual(l.nextFollowUpAt, at);
    await runTick(db, base, new Date(at.getTime() - 20 * 60_000));
    await runTick(db, base, new Date(at.getTime() - 10 * 60_000));
    const n = await db.select().from(notifications).where(sql`${notifications.memberId} = ${c.id} and ${notifications.type} = 'appointment'`);
    assert.equal(n.length, 1);
    const [ap] = await db.select().from(appointments);
    assert.ok(ap.remindedAt);
  });
});

describe("lead source is owner-only", async () => {
  const { redactLead, redactActivity, seesSource } = await import("../src/lib/sourceAccess.ts");
  test("only the super admin sees source by default; others get it stripped", async () => {
    const owner = await member("Owner", { role: "super_admin", receivesLeads: false });
    const admin = await member("Admin", { role: "admin", receivesLeads: false });
    const mkt = await member("Mkt", { role: "marketing_manager", receivesLeads: false });
    const c = await member("Asha");
    assert.equal(seesSource(owner), true);
    assert.equal(seesSource(admin), false);
    assert.equal(seesSource(mkt), false);
    assert.equal(seesSource(c), false);
    const id = await add(base, { campaign: "Diwali MBA", adName: "Video A" });
    const [l] = await db.select().from(leads).where(eq(leads.id, id));
    const r = redactLead(l, false);
    assert.equal(r.source, "other");
    assert.equal(r.campaign, null);
    assert.equal(r.adName, null);
    assert.equal(redactLead(l, true).campaign, "Diwali MBA");
    const [created] = await db.select().from(activities).where(sql`${activities.leadId} = ${id} and ${activities.type} = 'created'`);
    assert.match(created.body ?? "", /Meta/);
    assert.equal(redactActivity(created, false).body, null);
  });
});
