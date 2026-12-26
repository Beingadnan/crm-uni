import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { getDb, type DB } from "../src/db/index.ts";
import { activities, leads, notifications, statuses, tasks, teamMembers, teams, type TeamMember } from "../src/db/schema.ts";
import { DEFAULT_SETTINGS, DEFAULT_STATUSES, type CrmSettings } from "../src/lib/defaults.ts";
import { intakeLead } from "../src/lib/intake.ts";
import { logCall, setFollowUp } from "../src/lib/leadActions.ts";
import { setAvailability } from "../src/lib/availability.ts";
import { createTask, remindTasks, setTaskStatus } from "../src/lib/tasks.ts";
import { dayStats, flagsFor, presenceOf, runMonitoring } from "../src/lib/monitor.ts";
import { actorOf, type Actor } from "../src/lib/permissions.ts";
import { istAt } from "../src/lib/time.ts";

process.env.DATABASE_URL ??= "postgres://crm:crm@localhost:5432/crm_test";
const db: DB = await getDb();
after(async () => {
  await db.execute(sql`truncate notifications, activities, leads, team_members, teams, settings restart identity cascade`);
});

const cfg: CrmSettings = structuredClone(DEFAULT_SETTINGS);
// These tests are about routing and timing, not sign-in (tests/presence.test.ts covers that).
cfg.distribution.onlySignedIn = false;
cfg.distribution.maxUncalled = 0;
// Monday 21 Dec 2026, India time.
const at = (h: number, m = 0) => istAt(new Date("2026-12-21T06:00:00Z"), h * 60 + m);
const shift = { workStart: "10:00", workEnd: "18:00", workDays: [1, 2, 3, 4, 5, 6] };
let phoneN = 9600000000;

beforeEach(async () => {
  await db.execute(sql`truncate tasks, availability_log, notifications, activities, intake_events, audit_log, leads, routing_rules, settings, team_members, teams restart identity cascade`);
  for (const s of DEFAULT_STATUSES) await db.insert(statuses).values(s).onConflictDoNothing();
});

async function member(name: string, extra: Partial<TeamMember> = {}): Promise<Actor> {
  const [m] = await db.insert(teamMembers).values({ name, email: `${name.toLowerCase()}@x.test`, role: "counsellor", receivesLeads: true, signedInAt: at(9, 30), ...shift, ...extra }).returning();
  return actorOf(m);
}
async function lead(ownerId: string, now: Date) {
  const r = await intakeLead(db, { name: "Mon Lead", phone: String(phoneN++) }, { source: "website", cfg, now });
  const id = r.result === "rejected" ? "" : r.leadId!;
  await db.update(leads).set({ ownerId }).where(eq(leads.id, id));
  return id;
}
const row = async (id: string) => (await db.select().from(teamMembers).where(eq(teamMembers.id, id)))[0];

describe("team monitoring", () => {
  test("day stats count calls, answers, bursts and gaps from what was logged", async () => {
    const a = await member("Asha");
    const ids = [];
    for (let i = 0; i < 10; i++) ids.push(await lead(a.id, at(9)));
    // Ten "not answered" in three minutes at 11:00, then one real conversation.
    for (let i = 0; i < 9; i++) await logCall(db, a, { leadId: ids[i], outcome: "not_answered", note: "Rang, no answer" }, cfg, at(11, i % 3));
    await logCall(db, a, { leadId: ids[9], outcome: "spoke", note: "Talked about the course", statusKey: "contacted", followUpAt: at(15) , durationSec: 240 }, cfg, at(13));
    const s = (await dayStats(db, [await row(a.id)], at(14), at(14))).get(a.id)!;
    assert.equal(s.calls, 10);
    assert.equal(s.spoke, 1);
    assert.equal(s.talkSec, 240);
    assert.equal(s.hourly[11], 9);
    assert.equal(s.burst, 9);
    assert.equal(s.spokeNoNote, 0); // a talk cannot be saved without a note any more
    assert.equal(s.longestGapMin, 118); // 11:02 to 13:00 is the longest stretch with nothing logged
    const flags = flagsFor(s, { state: "active", mins: 5 }, cfg.monitoring);
    assert.ok(flags.some((f) => f.level === "red" && /9 calls logged within 5 minutes/.test(f.text)));
  });

  test("presence: not started, working, idle, off shift, on leave", async () => {
    const a = await member("Asha");
    const m = await row(a.id);
    const empty = (await dayStats(db, [m], at(11), at(11))).get(a.id)!;
    assert.deepEqual(presenceOf(m, empty, cfg.monitoring, at(11)), { state: "not_started", mins: 60 });
    assert.equal(presenceOf(m, { ...empty, lastAt: at(10, 50) }, cfg.monitoring, at(11)).state, "active");
    assert.deepEqual(presenceOf(m, { ...empty, lastAt: at(10) }, cfg.monitoring, at(11)), { state: "idle", mins: 60 });
    assert.equal(presenceOf(m, empty, cfg.monitoring, at(19)).state, "off_shift");
    assert.equal(presenceOf({ ...m, onLeaveUntil: "2026-12-22" }, empty, cfg.monitoring, at(11)).state, "on_leave");
  });

  test("idle alerts go to the person and their team leader, at most every 2 hours; the summary goes once a day", async () => {
    const leader = await member("Tara", { role: "team_leader", receivesLeads: false });
    const [t] = await db.insert(teams).values({ name: "MBA", leaderId: leader.id }).returning();
    const a = await member("Asha", { teamId: t.id });
    const [owner] = await db.insert(teamMembers).values({ name: "Owner", email: "owner@x.test", role: "super_admin", receivesLeads: false, ...shift }).returning();
    await lead(a.id, at(9));
    const r1 = await runMonitoring(db, cfg.monitoring, at(11));
    assert.equal(r1.idleAlerts, 1);
    const n = await db.select().from(notifications).where(eq(notifications.type, "idle"));
    assert.deepEqual(new Set(n.map((x) => x.memberId)), new Set([a.id, leader.id, owner.id]));
    assert.ok(n.some((x) => x.memberId === leader.id && /Asha hasn't started/.test(x.title)));
    assert.equal((await runMonitoring(db, cfg.monitoring, at(12))).idleAlerts, 0);
    assert.equal((await runMonitoring(db, cfg.monitoring, at(13, 5))).idleAlerts, 1);
    // Summary at 18:30, once.
    assert.equal((await runMonitoring(db, cfg.monitoring, at(18, 31))).summary, true);
    assert.equal((await runMonitoring(db, cfg.monitoring, at(18, 40))).summary, false);
    const [sum] = await db.select().from(notifications).where(eq(notifications.type, "daily_summary"));
    assert.equal(sum.memberId, owner.id);
    assert.match(sum.body ?? "", /No calls: Asha/);
  });

  test("nobody waiting means no idle alert", async () => {
    await member("Asha");
    assert.equal((await runMonitoring(db, cfg.monitoring, at(12))).idleAlerts, 0);
    assert.equal((await db.select().from(activities)).length, 0);
  });
});

describe("breaks, rescheduling and tasks", () => {
  test("a break isn't idle or a gap, but long breaks are flagged", async () => {
    const a = await member("Asha");
    await lead(a.id, at(9));
    await logCall(db, a, { leadId: (await db.select().from(leads))[0].id, outcome: "not_answered", note: "Rang, no answer" }, cfg, at(10, 5));
    await setAvailability(db, a.id, "break", at(11));
    let m = await row(a.id);
    let s = (await dayStats(db, [m], at(12, 30), at(12, 30))).get(a.id)!;
    assert.deepEqual(presenceOf(m, s, cfg.monitoring, at(12, 30)), { state: "break", mins: 90 });
    assert.equal(s.breakMin, 90);
    assert.equal(s.longestGapMin, 55); // 10:05 to 11:00; the break is left out
    assert.equal((await runMonitoring(db, cfg.monitoring, at(12, 30))).idleAlerts, 0);
    assert.ok(flagsFor(s, presenceOf(m, s, cfg.monitoring, at(12, 30)), cfg.monitoring).some((f) => /1 h 30 min on break/.test(f.text)));
    await setAvailability(db, a.id, "available", at(12, 40));
    m = await row(a.id);
    s = (await dayStats(db, [m], at(13), at(13))).get(a.id)!;
    assert.equal(s.breakMin, 100);
    assert.equal(presenceOf(m, s, cfg.monitoring, at(13)).state, "active");
  });

  test("moving a follow-up needs a reason when asked, counts pushes, and a call resets them", async () => {
    const a = await member("Asha");
    const id = await lead(a.id, at(9));
    await setFollowUp(db, a, id, at(12), null, at(10));
    await assert.rejects(setFollowUp(db, a, id, at(13), null, at(10), { needReason: true }), /Say why/);
    for (let h = 13; h <= 15; h++) await setFollowUp(db, a, id, at(h), null, at(10), { reason: "Student busy or in class", needReason: true });
    // The first move also counts: a new lead already has its first-call time.
    assert.equal((await db.select().from(leads).where(eq(leads.id, id)))[0].pushCount, 4);
    const s = (await dayStats(db, [await row(a.id)], at(11), at(11))).get(a.id)!;
    assert.equal(s.pushedLeads, 1);
    await logCall(db, a, { leadId: id, outcome: "busy", note: "Rang, no answer" }, cfg, at(11));
    assert.equal((await db.select().from(leads).where(eq(leads.id, id)))[0].pushCount, 0);
  });

  test("tasks: managers give them to their team only; reminders once; done is recorded on the student", async () => {
    const leader = await member("Tara", { role: "team_leader", receivesLeads: false });
    const [t] = await db.insert(teams).values({ name: "MBA", leaderId: leader.id }).returning();
    const a = await member("Asha", { teamId: t.id });
    const b = await member("Bilal");
    const id = await lead(a.id, at(9));
    await assert.rejects(createTask(db, a, { title: "Help Bilal", assigneeId: b.id, dueAt: at(12) }, at(10)), /only to yourself/);
    await assert.rejects(createTask(db, leader, { title: "Call him", assigneeId: b.id, dueAt: at(12) }, at(10)), /only to yourself/);
    const task = await createTask(db, leader, { title: "Send fee PDF", assigneeId: a.id, leadId: id, dueAt: at(12) }, at(10));
    assert.equal((await db.select().from(notifications).where(eq(notifications.type, "task"))).length, 1);
    assert.equal(await remindTasks(db, at(11, 50)), 1);
    assert.equal(await remindTasks(db, at(11, 55)), 0);
    const late = (await dayStats(db, [await row(a.id)], at(13), at(13))).get(a.id)!;
    assert.equal(late.tasksOverdue, 1);
    await assert.rejects(setTaskStatus(db, b, task.id, "done"), /isn't your task/);
    await setTaskStatus(db, a, task.id, "done", at(13));
    const [hist] = await db.select().from(activities).where(sql`${activities.body} = 'Task done: Send fee PDF'`);
    assert.equal(hist.leadId, id);
    assert.equal((await db.select().from(tasks))[0].doneBy, a.id);
    assert.ok((await db.select().from(notifications)).some((n) => n.memberId === leader.id && /finished/.test(n.title)));
  });
});
