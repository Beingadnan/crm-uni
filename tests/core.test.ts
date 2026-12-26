import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { getDb, type DB } from "../src/db/index.ts";
import { activities, leads, notifications, partnerPayouts, partners, payments, routingRules, statuses, teamMembers, teams, type TeamMember } from "../src/db/schema.ts";
import { DEFAULT_SETTINGS, DEFAULT_STATUSES, type CrmSettings } from "../src/lib/defaults.ts";
import { partnerEnquiry, refreshCommission } from "../src/lib/partners.ts";
import { intakeLead } from "../src/lib/intake.ts";
import { ActionError, changeStage, getLeadFor, logCall, reassign } from "../src/lib/leadActions.ts";
import { actorOf, type Actor } from "../src/lib/permissions.ts";
import { normalizePhone } from "../src/lib/phone.ts";
import { istAt, nextShiftStart, onShift, shiftMinutesBetween } from "../src/lib/time.ts";
import { runTick } from "../src/lib/tick.ts";

process.env.DATABASE_URL ??= "postgres://crm:crm@localhost:5432/crm_test";
let db: DB;
const cfg: CrmSettings = structuredClone(DEFAULT_SETTINGS);
// These tests are about routing and timing, not sign-in (tests/presence.test.ts covers that).
cfg.distribution.onlySignedIn = false;

// Monday 21 Dec 2026, 11:00 India time
const MON_11 = istAt(new Date("2026-12-21T06:00:00Z"), 11 * 60);
const mins = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

async function reset() {
  db ??= await getDb();
  await db.execute(
    sql`truncate partner_payouts, payments, partners, notifications, activities, intake_events, audit_log, imports, leads, routing_rules, settings, team_members, teams restart identity cascade`,
  );
  for (const s of DEFAULT_STATUSES) await db.insert(statuses).values(s).onConflictDoNothing();
}

async function member(name: string, extra: Partial<TeamMember> = {}): Promise<Actor> {
  const [m] = await db
    .insert(teamMembers)
    .values({ name, email: `${name.toLowerCase()}@example.test`, role: "counsellor", ...extra })
    .returning();
  return actorOf(m);
}

let phoneN = 9000000000;
const lead = (extra: Record<string, unknown> = {}) => ({ name: "Test Lead", phone: String(phoneN++), course: "Online MBA", ...extra });

beforeEach(reset);
after(async () => {
  await reset();
});

describe("phone numbers", () => {
  test("normalises Indian mobiles", () => {
    assert.equal(normalizePhone("+91 98123 45678"), "9812345678");
    assert.equal(normalizePhone("09812345678"), "9812345678");
    assert.equal(normalizePhone("919812345678"), "9812345678");
    assert.equal(normalizePhone("12345"), null);
    assert.equal(normalizePhone("5812345678"), null);
  });
});

describe("shift times", () => {
  const shift = { workStart: "10:00", workEnd: "19:00", workDays: [1, 2, 3, 4, 5, 6] };
  test("on and off shift", () => {
    assert.equal(onShift(shift, MON_11), true);
    assert.equal(onShift(shift, istAt(MON_11, 20 * 60)), false);
    assert.equal(onShift(shift, istAt(MON_11, 11 * 60, -1)), false); // Sunday
  });
  test("next shift start after hours and on Sunday", () => {
    assert.deepEqual(nextShiftStart(shift, istAt(MON_11, 20 * 60)), istAt(MON_11, 10 * 60, 1));
    const sat8pm = istAt(MON_11, 20 * 60, 5);
    assert.deepEqual(nextShiftStart(shift, sat8pm), istAt(MON_11, 10 * 60, 7)); // skips Sunday to Monday
  });
  test("working minutes skip the night", () => {
    assert.equal(shiftMinutesBetween(shift, istAt(MON_11, 18 * 60 + 50), istAt(MON_11, 10 * 60 + 10, 1)), 20);
  });
});

describe("distribution", () => {
  test("round-robin in turn, skipping people on leave and inactive", async () => {
    const a = await member("Asha");
    const b = await member("Bilal");
    await member("Chetan", { onLeaveUntil: "2026-12-25" });
    await member("Divya", { active: false });
    await member("Esha", { role: "admin", receivesLeads: false });
    const owners: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await intakeLead(db, lead(), { source: "meta", cfg, now: mins(MON_11, i) });
      assert.equal(r.result, "created");
      owners.push(r.result === "created" ? r.ownerId : null);
    }
    assert.deepEqual(owners, [a.id, b.id, a.id, b.id]);
  });

  test("daily cap is respected; extra leads wait and are given out by the tick", async () => {
    const a = await member("Asha", { dailyCap: 1 });
    const r1 = await intakeLead(db, lead(), { source: "meta", cfg, now: MON_11 });
    const r2 = await intakeLead(db, lead(), { source: "meta", cfg, now: mins(MON_11, 1) });
    assert.equal(r1.result === "created" && r1.ownerId, a.id);
    assert.equal(r2.result === "created" && r2.ownerId, null);
    const nextDay = istAt(MON_11, 10 * 60 + 5, 1);
    const t = await runTick(db, cfg, nextDay);
    assert.equal(t.assigned, 1);
  });

  test("prefers people on shift; out of hours the first call is set for shift start", async () => {
    const day = await member("Day", { workStart: "10:00", workEnd: "19:00" });
    const late = await member("Late", { workStart: "12:00", workEnd: "21:00" });
    const at8pm = istAt(MON_11, 20 * 60);
    const r = await intakeLead(db, lead(), { source: "website", cfg, now: at8pm });
    assert.equal(r.result === "created" && r.ownerId, late.id);
    const at10pm = istAt(MON_11, 22 * 60);
    const r2 = await intakeLead(db, lead(), { source: "website", cfg, now: at10pm });
    assert.equal(r2.result, "created");
    const [l2] = await db.select().from(leads).where(eq(leads.id, r2.result === "created" ? r2.leadId : ""));
    const owner = l2.ownerId === day.id ? day : late;
    assert.deepEqual(l2.nextFollowUpAt, nextShiftStart(owner, at10pm));
  });

  test("routing rule sends a university's leads to its people", async () => {
    await member("Asha");
    const b = await member("Bilal");
    await db.insert(routingRules).values({ name: "Amity to Bilal", match: { university: ["Amity"] }, memberIds: [b.id] });
    for (let i = 0; i < 3; i++) {
      const r = await intakeLead(db, lead({ university: "amity" }), { source: "meta", cfg, now: mins(MON_11, i) });
      assert.equal(r.result === "created" && r.ownerId, b.id);
    }
  });

  test("load-balanced mode gives the next lead to whoever has fewest open", async () => {
    const a = await member("Asha");
    const b = await member("Bilal");
    const lb = { ...cfg, distribution: { ...cfg.distribution, mode: "load_balanced" as const } };
    await intakeLead(db, lead(), { source: "import", cfg, ownerId: a.id, now: MON_11 });
    await intakeLead(db, lead(), { source: "import", cfg, ownerId: a.id, now: MON_11 });
    const r = await intakeLead(db, lead(), { source: "meta", cfg: lb, now: mins(MON_11, 1) });
    assert.equal(r.result === "created" && r.ownerId, b.id);
  });

  test("20 leads at the same moment: no lost or doubled leads, split evenly", async () => {
    const people = [await member("A1"), await member("A2"), await member("A3"), await member("A4")];
    const rs = await Promise.all(
      Array.from({ length: 20 }, () => intakeLead(db, lead(), { source: "meta", cfg, now: MON_11 })),
    );
    assert.ok(rs.every((r) => r.result === "created"));
    const counts = await db
      .select({ o: leads.ownerId, n: sql<number>`count(*)::int` })
      .from(leads)
      .groupBy(leads.ownerId);
    assert.equal(counts.length, 4);
    for (const c of counts) assert.equal(c.n, 5, `uneven split ${JSON.stringify(counts)}`);
    assert.ok(people.length === 4);
  });
});

describe("repeats and retries", () => {
  test("same phone again joins the first lead and keeps its owner", async () => {
    const a = await member("Asha");
    await member("Bilal");
    const r1 = await intakeLead(db, lead({ phone: "+91 98111 22233" }), { source: "meta", cfg, now: MON_11 });
    const r2 = await intakeLead(db, { name: "Same", phone: "9811122233", city: "Pune" }, { source: "website", cfg, now: mins(MON_11, 5) });
    assert.equal(r2.result, "repeat");
    assert.equal(r1.result === "created" && r2.result === "repeat" && r1.leadId === r2.leadId, true);
    const [l] = await db.select().from(leads);
    assert.equal(l.enquiryCount, 2);
    assert.equal(l.city, "Pune");
    assert.equal(l.ownerId, a.id);
    assert.equal((await db.select().from(leads)).length, 1);
  });

  test("a closed lead that enquires again goes back to New", async () => {
    const a = await member("Asha");
    const r = await intakeLead(db, lead({ phone: "9822233344" }), { source: "meta", cfg, now: MON_11 });
    const id = r.result === "created" ? r.leadId : "";
    await assert.rejects(logCall(db, a, { leadId: id, outcome: "spoke", note: "Talked about the course", statusKey: "not_interested" }, cfg, mins(MON_11, 2)), /Pick why/);
    await logCall(db, a, { leadId: id, outcome: "spoke", note: "Talked about the course", statusKey: "not_interested", closeReason: "Fees too high" }, cfg, mins(MON_11, 2));
    assert.equal((await db.select().from(leads).where(eq(leads.id, id)))[0].closeReason, "Fees too high");
    await intakeLead(db, { name: "x", phone: "9822233344" }, { source: "website", cfg, now: mins(MON_11, 60) });
    const [l] = await db.select().from(leads).where(eq(leads.id, id));
    assert.equal(l.statusKey, "assigned");
    assert.equal(l.closeReason, null);
    const notes = await db.select().from(notifications).where(eq(notifications.type, "re_enquiry"));
    assert.equal(notes.length, 1);
    assert.ok(l.nextFollowUpAt);
  });

  test("the same webhook delivery twice makes one lead", async () => {
    await member("Asha");
    const p = lead();
    const r1 = await intakeLead(db, p, { source: "meta", cfg, idempotencyKey: "leadgen-123", now: MON_11 });
    const r2 = await intakeLead(db, p, { source: "meta", cfg, idempotencyKey: "leadgen-123", now: MON_11 });
    assert.equal(r1.result, "created");
    assert.equal(r2.result, "already_received");
    const [l] = await db.select().from(leads);
    assert.equal(l.enquiryCount, 1);
  });

  test("rejects a lead with no usable phone or email", async () => {
    const r = await intakeLead(db, { name: "No contact", phone: "123" }, { source: "website", cfg });
    assert.equal(r.result, "rejected");
  });
});

describe("calls and follow-ups", () => {
  test("unanswered calls follow the cadence and close after the last try", async () => {
    const a = await member("Asha");
    const r = await intakeLead(db, lead(), { source: "meta", cfg, now: MON_11 });
    const id = r.result === "created" ? r.leadId : "";
    let now = MON_11;
    const r1 = await logCall(db, a, { leadId: id, outcome: "not_answered", note: "Rang, no answer" }, cfg, now);
    assert.equal(r1.statusKey, "contact_attempted");
    assert.deepEqual(r1.nextFollowUpAt, mins(now, 60));
    now = mins(now, 60);
    const r2 = await logCall(db, a, { leadId: id, outcome: "busy", note: "Rang, no answer" }, cfg, now);
    assert.deepEqual(r2.nextFollowUpAt, mins(now, 240));
    now = mins(now, 240); // 16:00
    const r3 = await logCall(db, a, { leadId: id, outcome: "switched_off", note: "Rang, no answer" }, cfg, now);
    assert.deepEqual(r3.nextFollowUpAt, istAt(MON_11, 10 * 60, 1));
    for (let i = 0; i < 2; i++) await logCall(db, a, { leadId: id, outcome: "not_answered", note: "Rang, no answer" }, cfg, now);
    const last = await logCall(db, a, { leadId: id, outcome: "not_answered", note: "Rang, no answer" }, cfg, now);
    assert.equal(last.statusKey, "not_reachable");
    assert.equal(last.nextFollowUpAt, null);
    assert.equal(last.attempts, 6);
  });

  test("Interested needs a follow-up date; the first conversation is recorded", async () => {
    const a = await member("Asha");
    const r = await intakeLead(db, lead(), { source: "meta", cfg, now: MON_11 });
    const id = r.result === "created" ? r.leadId : "";
    const [l0] = await db.select().from(leads).where(eq(leads.id, id));
    assert.equal(l0.statusKey, "assigned");
    await assert.rejects(logCall(db, a, { leadId: id, outcome: "spoke", note: "Talked about the course", statusKey: "interested" }, cfg, MON_11), ActionError);
    const when = istAt(MON_11, 15 * 60, 1);
    const ok = await logCall(db, a, { leadId: id, outcome: "spoke", note: "Talked about the course", statusKey: "interested", followUpAt: when, priority: "high" }, cfg, MON_11);
    assert.deepEqual(ok.nextFollowUpAt, when);
    const [l] = await db.select().from(leads).where(eq(leads.id, id));
    assert.ok(l.firstContactedAt);
    assert.equal(l.priority, "high");
  });

  test("reaching Application Submitted tells the team leader and admins", async () => {
    const boss = await member("Admin", { role: "admin", receivesLeads: false });
    const tl = await member("Tara", { role: "team_leader", receivesLeads: false });
    const [t] = await db.insert(teams).values({ name: "North", leaderId: tl.id }).returning();
    const a = await member("Asha", { teamId: t.id });
    const r = await intakeLead(db, lead(), { source: "meta", cfg, now: MON_11 });
    const id = r.result === "created" ? r.leadId : "";
    await changeStage(db, a, id, "application_submitted", istAt(MON_11, 12 * 60, 2), MON_11);
    const alerts = await db.select().from(notifications).where(eq(notifications.type, "stage_alert"));
    assert.deepEqual(alerts.map((x) => x.memberId).sort(), [boss.id, tl.id].sort());
  });

  test("a director can see leads but not change them", async () => {
    const d = await member("Dev", { role: "director", receivesLeads: false });
    await member("Asha");
    const r = await intakeLead(db, lead(), { source: "meta", cfg, now: MON_11 });
    const id = r.result === "created" ? r.leadId : "";
    await assert.doesNotReject(getLeadFor(db, d, id));
    await assert.rejects(logCall(db, d, { leadId: id, outcome: "busy", note: "Rang, no answer" }, cfg, MON_11), ActionError);
  });
});

describe("late first calls", () => {
  test("flags a lead not called within 15 working minutes, once", async () => {
    await member("Asha");
    const c = { ...cfg, sla: { ...cfg.sla, minutesPerLead: 0, staleDays: 0 } };
    await intakeLead(db, lead(), { source: "meta", cfg: c, now: MON_11 });
    assert.equal((await runTick(db, c, mins(MON_11, 10))).late, 0);
    assert.equal((await runTick(db, c, mins(MON_11, 16))).late, 1);
    assert.equal((await runTick(db, c, mins(MON_11, 30))).late, 0);
    const breaches = await db.select().from(activities).where(eq(activities.type, "sla_breach"));
    assert.equal(breaches.length, 1);
  });

  test("with auto-reassign on, a lead not called in time moves to the next person", async () => {
    const a = await member("Asha");
    const b = await member("Bilal");
    const c2 = { ...cfg, sla: { firstCallMinutes: 15, reassignAfterMinutes: 30, minutesPerLead: 0, staleDays: 0 } };
    const r = await intakeLead(db, lead(), { source: "meta", cfg: c2, now: MON_11 });
    assert.equal(r.result === "created" && r.ownerId, a.id);
    const t = await runTick(db, c2, mins(MON_11, 31));
    assert.equal(t.reassigned, 1);
    const [l] = await db.select().from(leads);
    assert.equal(l.ownerId, b.id);
  });
});

describe("who can see what", () => {
  test("counsellors see only their own leads; team leaders see their team's", async () => {
    const tl = await member("Tara", { role: "team_leader", receivesLeads: false });
    const [t] = await db.insert(teams).values({ name: "North", leaderId: tl.id }).returning();
    const a = await member("Asha", { teamId: t.id });
    const b = await member("Bilal");
    const r1 = await intakeLead(db, lead(), { source: "meta", cfg, now: MON_11 });
    const r2 = await intakeLead(db, lead(), { source: "meta", cfg, now: mins(MON_11, 1) });
    const idA = r1.result === "created" ? r1.leadId : "";
    const idB = r2.result === "created" ? r2.leadId : "";
    await assert.doesNotReject(getLeadFor(db, a, idA));
    await assert.rejects(getLeadFor(db, a, idB), ActionError);
    await assert.rejects(logCall(db, b, { leadId: idA, outcome: "busy", note: "Rang, no answer" }, cfg), ActionError);
    await assert.doesNotReject(getLeadFor(db, tl, idA));
    await assert.rejects(getLeadFor(db, tl, idB), ActionError);
    await assert.rejects(reassign(db, a, [idA], b.id, cfg), ActionError);
    assert.equal(await reassign(db, tl, [idB], a.id, cfg), 0); // not their team's lead
    await assert.rejects(reassign(db, tl, [idA], b.id, cfg), ActionError); // Bilal isn't in their team
  });

  test("a branch manager sees their branch and can move leads", async () => {
    const m = await member("Maya", { role: "branch_manager", receivesLeads: false, branch: "Noida" });
    const [t] = await db.insert(teams).values({ name: "Noida team", branch: "Noida" }).returning();
    await member("Asha", { teamId: t.id });
    const b = await member("Bilal", { teamId: t.id });
    const outsider = await member("Omar", { receivesLeads: false });
    const r = await intakeLead(db, lead(), { source: "meta", cfg, now: MON_11 });
    const id = r.result === "created" ? r.leadId : "";
    await assert.rejects(reassign(db, m, [id], outsider.id, cfg), ActionError);
    assert.equal(await reassign(db, m, [id], b.id, cfg, mins(MON_11, 2)), 1);
    const got = await db.select().from(notifications).where(eq(notifications.memberId, b.id));
    assert.ok(got.length >= 1);
    const [l] = await db.select().from(leads);
    assert.equal(l.ownerId, b.id);
  });
});

describe("admission partners", () => {
  test("a partner login sees only its own students, and cannot change them", async () => {
    await member("Asha");
    const [p1] = await db.insert(partners).values({ name: "Ravi", company: "Ravi Edu", status: "active" }).returning();
    const [p2] = await db.insert(partners).values({ name: "Sita", company: "Sita Classes", status: "active" }).returning();
    const login = await member("RaviLogin", { role: "partner", partnerId: p1.id, receivesLeads: false });
    const mine = await intakeLead(db, lead(), { source: "partner", cfg, partnerId: p1.id, now: MON_11 });
    const theirs = await intakeLead(db, lead(), { source: "partner", cfg, partnerId: p2.id, now: MON_11 });
    const own = await intakeLead(db, lead(), { source: "meta", cfg, now: MON_11 });
    const id = (r: typeof mine) => (r.result === "created" ? r.leadId : "");
    assert.deepEqual(login.perms, ["portal.partner"]);
    await assert.doesNotReject(getLeadFor(db, login, id(mine)));
    await assert.rejects(getLeadFor(db, login, id(theirs)), ActionError);
    await assert.rejects(getLeadFor(db, login, id(own)), ActionError);
    await assert.rejects(logCall(db, login, { leadId: id(mine), outcome: "busy", note: "Rang, no answer" }, cfg), ActionError);
    // Partner students are still shared out to counsellors.
    const [l] = await db.select().from(leads).where(eq(leads.id, id(mine)));
    assert.ok(l.ownerId);
  });

  test("admission books the partner's commission once: flat and percent", async () => {
    const a = await member("Asha");
    await member("Fin", { role: "finance", receivesLeads: false });
    const [flat] = await db.insert(partners).values({ name: "Flat", status: "active", commissionType: "flat", commissionValue: 500000 }).returning();
    const [pct] = await db.insert(partners).values({ name: "Pct", status: "active", commissionType: "percent", commissionValue: 1000 }).returning();
    const r1 = await intakeLead(db, lead(), { source: "partner", cfg, partnerId: flat.id, now: MON_11 });
    const r2 = await intakeLead(db, lead(), { source: "partner", cfg, partnerId: pct.id, now: MON_11 });
    const id1 = r1.result === "created" ? r1.leadId : "";
    const id2 = r2.result === "created" ? r2.leadId : "";
    await db.insert(payments).values({ leadId: id2, type: "initial", amountPaise: 12_000_000, paidOn: "2026-12-21" });
    const when = istAt(MON_11, 12 * 60, 1);
    await changeStage(db, a, id1, "admitted", when, MON_11);
    await changeStage(db, a, id2, "admitted", when, MON_11);
    await changeStage(db, a, id1, "documents_pending", when, MON_11);
    await changeStage(db, a, id1, "admitted", when, MON_11); // admitted again: no second payout
    const rows = await db.select().from(partnerPayouts);
    assert.equal(rows.length, 2);
    assert.equal(rows.find((r) => r.partnerId === flat.id)!.amountPaise, 500000);
    assert.equal(rows.find((r) => r.partnerId === pct.id)!.amountPaise, 1_200_000); // 10% of ₹1,20,000
    // A fee recorded after admission updates a % commission that isn't paid yet.
    await db.insert(payments).values({ leadId: id2, type: "final", amountPaise: 3_000_000, paidOn: "2026-12-22" });
    assert.equal(await refreshCommission(db, id2), 1_500_000);
    const alerts = await db.select().from(notifications).where(eq(notifications.type, "stage_alert"));
    assert.ok(alerts.some((n) => n.title.startsWith("Commission due")));
  });
});

describe("partner enquiries from the website", () => {
  test("become partner prospects, not student leads, and repeats are merged", async () => {
    const owner = await member("Owner", { role: "super_admin", receivesLeads: false });
    const body = { kind: "partner", name: "Ravi", phone: "+91 98110 22222", organisation: "Ravi Edu", city: "Lucknow", partnerType: "Consultant", page: "/collaborate" };
    const a = await partnerEnquiry(db, body);
    const b = await partnerEnquiry(db, { ...body, email: "ravi@example.test" });
    assert.equal(a.ok, true);
    assert.equal(b.duplicate, true);
    const rows = await db.select().from(partners);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "prospect");
    assert.equal(rows[0].company, "Ravi Edu");
    assert.equal((await db.select().from(leads)).length, 0);
    const n = await db.select().from(notifications).where(eq(notifications.memberId, owner.id));
    assert.equal(n.length, 1);
    assert.equal((await partnerEnquiry(db, { kind: "partner", name: "x" })).ok, false);
  });
});
