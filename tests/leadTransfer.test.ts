import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { getDb, type DB } from "../src/db/index.ts";
import { activities, leads, statuses, teamMembers, type TeamMember } from "../src/db/schema.ts";
import { DEFAULT_SETTINGS, DEFAULT_STATUSES, type CrmSettings } from "../src/lib/defaults.ts";
import { intakeLead } from "../src/lib/intake.ts";
import { ActionError, addNote, changeStage, logCall, reassign } from "../src/lib/leadActions.ts";
import { actorOf, type Actor } from "../src/lib/permissions.ts";
import { istAt } from "../src/lib/time.ts";
import { runTick } from "../src/lib/tick.ts";

process.env.DATABASE_URL ??= "postgres://crm:crm@localhost:5432/crm_test";
let db: DB;
const cfg: CrmSettings = structuredClone(DEFAULT_SETTINGS);
// These tests are about routing and timing, not sign-in (tests/presence.test.ts covers that).
cfg.distribution.onlySignedIn = false;
cfg.distribution.maxUncalled = 0;
cfg.sla.minutesPerLead = 3;
cfg.sla.staleDays = 3;

// Monday 21 Dec 2026, 11:00 India time (shift 10:00 to 18:00, Monday to Saturday).
const MON_11 = istAt(new Date("2026-12-21T06:00:00Z"), 11 * 60);
const at = (m: number) => new Date(MON_11.getTime() + m * 60_000);
const days = (d: number, m = 0) => new Date(MON_11.getTime() + d * 86_400_000 + m * 60_000);

async function reset() {
  db ??= await getDb();
  await db.execute(sql`truncate notifications, activities, intake_events, audit_log, appointments, applications, leads, routing_rules, settings, team_members, teams restart identity cascade`);
  for (const s of DEFAULT_STATUSES) await db.insert(statuses).values(s).onConflictDoNothing();
}
async function member(name: string, extra: Partial<TeamMember> = {}): Promise<Actor> {
  const [m] = await db.insert(teamMembers).values({ name, email: `${name.toLowerCase()}@example.test`, role: "counsellor", ...extra }).returning();
  return actorOf(m);
}
let phoneN = 9100000000;
/** A lead given straight to `owner` at `now`. */
async function give(owner: Actor, now: Date) {
  const r = await intakeLead(db, { name: "Student", phone: String(phoneN++), course: "Online MBA" }, { source: "website", cfg, now, ownerId: owner.id });
  assert.ok(r.result === "created");
  return r.leadId;
}
const get = async (id: string) => (await db.select().from(leads).where(eq(leads.id, id)))[0];
const moves = async (id: string) =>
  (await db.select().from(activities).where(and(eq(activities.leadId, id), eq(activities.type, "reassigned")))).filter((a) => (a.meta as { why?: string }).why);

beforeEach(reset);
after(reset);

describe("3-minute first-call rule", () => {
  test("called with a result within the time: stays", async () => {
    const a = await member("Asha");
    await member("Bilal");
    const id = await give(a, at(0));
    assert.equal((await get(id)).callDeadlineAt?.getTime(), at(3).getTime());
    await logCall(db, a, { leadId: id, outcome: "not_answered", note: "No pickup" }, cfg, at(2));
    await runTick(db, cfg, at(4));
    assert.equal((await get(id)).ownerId, a.id);
  });

  test("not called in time: moves to another counsellor, with the history recorded", async () => {
    const a = await member("Asha");
    const b = await member("Bilal");
    const id = await give(a, at(0));
    await runTick(db, cfg, at(2));
    assert.equal((await get(id)).ownerId, a.id);
    await runTick(db, cfg, at(4));
    const l = await get(id);
    assert.equal(l.ownerId, b.id);
    assert.ok(l.autoTransferredAt);
    assert.ok(l.callDeadlineAt && l.callDeadlineAt > at(4), "the new owner gets a fresh clock");
    const [m] = await moves(id);
    const meta = m.meta as Record<string, unknown>;
    assert.equal(meta.why, "call_time");
    assert.equal(meta.from, a.id);
    assert.equal(meta.to, b.id);
    assert.equal(meta.prevAssignedAt, at(0).toISOString());
    // The old owner can't log on it any more.
    await assert.rejects(logCall(db, a, { leadId: id, outcome: "spoke", note: "Talked about the course", statusKey: "contacted", followUpAt: days(1) }, cfg, at(5)), ActionError);
  });

  test("a note or stage change without a call does not count as calling", async () => {
    const a = await member("Asha");
    const b = await member("Bilal");
    const id1 = await give(a, at(0));
    const id2 = await give(a, at(0));
    await addNote(db, a, id1, "Will call soon", at(1));
    await changeStage(db, a, id2, "contacted", days(1), at(1), { cfg });
    await runTick(db, cfg, at(7));
    assert.equal((await get(id1)).ownerId, b.id);
    assert.equal((await get(id2)).ownerId, b.id);
  });

  test("a call that ended without a saved result is not seen, so the lead moves", async () => {
    const a = await member("Asha");
    const b = await member("Bilal");
    const id = await give(a, at(0));
    // (The phone call happened, but nothing was saved in the CRM.)
    await runTick(db, cfg, at(4));
    assert.equal((await get(id)).ownerId, b.id);
  });

  test("Interested after a real call: stays", async () => {
    const a = await member("Asha");
    await member("Bilal");
    const id = await give(a, at(0));
    await logCall(db, a, { leadId: id, outcome: "spoke", statusKey: "interested", followUpAt: days(1), note: "Wants MBA" }, cfg, at(1));
    await runTick(db, cfg, at(10));
    assert.equal((await get(id)).ownerId, a.id);
  });

  test("ten leads at once share 30 minutes; only the ones not called move", async () => {
    const a = await member("Asha");
    const b = await member("Bilal");
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) ids.push(await give(a, at(0)));
    for (const id of ids) assert.equal((await get(id)).callDeadlineAt?.getTime(), at(30).getTime());
    for (const id of ids.slice(0, 7)) await logCall(db, a, { leadId: id, outcome: "busy", note: "Rang, no answer" }, cfg, at(20));
    await runTick(db, cfg, at(29));
    assert.equal((await Promise.all(ids.map(get))).filter((l) => l.ownerId === a.id).length, 10);
    await runTick(db, cfg, at(31));
    const owners = (await Promise.all(ids.map(get))).map((l) => l.ownerId);
    assert.equal(owners.filter((o) => o === a.id).length, 7);
    assert.equal(owners.filter((o) => o === b.id).length, 3);
  });

  test("a lead that arrives while the batch is running stretches it by 3 minutes", async () => {
    const a = await member("Asha");
    await member("Bilal");
    const x = await give(a, at(0));
    const y = await give(a, at(0));
    const z = await give(a, at(4));
    for (const id of [x, y, z]) assert.equal((await get(id)).callDeadlineAt?.getTime(), at(9).getTime());
  });

  test("off shift: the clock starts when the shift starts", async () => {
    const a = await member("Asha");
    const night = istAt(MON_11, 22 * 60);
    const id = await give(a, night);
    assert.equal((await get(id)).callDeadlineAt?.getTime(), istAt(MON_11, 10 * 60 + 3, 1).getTime());
  });

  test("moved by hand before the deadline: the new owner gets their own clock", async () => {
    const a = await member("Asha");
    const b = await member("Bilal");
    const c = await member("Chetan");
    const owner = await member("Owner", { role: "super_admin", receivesLeads: false });
    const id = await give(a, at(0));
    await reassign(db, owner, [id], b.id, cfg, at(2));
    assert.equal((await get(id)).callDeadlineAt?.getTime(), at(5).getTime());
    await runTick(db, cfg, at(4));
    assert.equal((await get(id)).ownerId, b.id);
    await runTick(db, cfg, at(6));
    assert.notEqual((await get(id)).ownerId, b.id);
    assert.ok([a.id, c.id].includes((await get(id)).ownerId!));
  });

  test("closed, junk or admitted leads never move", async () => {
    const a = await member("Asha");
    await member("Bilal");
    const id1 = await give(a, at(0));
    const id2 = await give(a, at(0));
    await changeStage(db, a, id1, "not_interested", null, at(1), { cfg, reason: "Fees too high" });
    await changeStage(db, a, id2, "junk", null, at(1), { cfg });
    await runTick(db, cfg, at(10));
    assert.equal((await get(id1)).ownerId, a.id);
    assert.equal((await get(id2)).ownerId, a.id);
  });

  test("two transfer jobs at the same time: the lead moves once", async () => {
    const a = await member("Asha");
    await member("Bilal");
    await member("Chetan");
    const id = await give(a, at(0));
    await Promise.all([runTick(db, cfg, at(4)), runTick(db, cfg, at(4))]);
    assert.equal((await moves(id)).length, 1);
  });

  test("a call saved exactly at the deadline wins", async () => {
    const a = await member("Asha");
    await member("Bilal");
    const id = await give(a, at(0));
    await logCall(db, a, { leadId: id, outcome: "switched_off", note: "Rang, no answer" }, cfg, at(3));
    await runTick(db, cfg, at(3));
    assert.equal((await get(id)).ownerId, a.id);
  });

  test("nobody else free: stays with the counsellor once; owner inactive: goes to Unassigned", async () => {
    const a = await member("Asha");
    const id = await give(a, at(0));
    await runTick(db, cfg, at(4));
    let l = await get(id);
    assert.equal(l.ownerId, a.id);
    assert.equal(l.callDeadlineAt, null, "not tried again every tick");
    await runTick(db, cfg, at(8));
    assert.equal((await db.select().from(activities).where(and(eq(activities.leadId, id), sql`${activities.meta}->>'kind' = 'no_one_free'`))).length, 1);

    const b = await member("Bilal");
    const id2 = await give(b, at(10));
    await db.update(teamMembers).set({ active: false }).where(eq(teamMembers.id, b.id));
    await db.update(teamMembers).set({ receivesLeads: false }).where(eq(teamMembers.id, a.id));
    await runTick(db, cfg, at(14));
    l = await get(id2);
    assert.equal(l.ownerId, null);
  });
});

describe("3-day no-work rule", () => {
  async function called(outcome: "not_answered" | "spoke", note: string) {
    const a = await member("Asha");
    const b = await member("Bilal");
    const id = await give(a, at(0));
    await logCall(db, a, outcome === "spoke" ? { leadId: id, outcome, statusKey: "contacted", followUpAt: days(1), note } : { leadId: id, outcome, note }, cfg, at(1));
    return { a, b, id };
  }

  test("Follow-up needed (Contacted), no work for 3 days: moves", async () => {
    const { b, id } = await called("spoke", "Call tomorrow");
    await runTick(db, cfg, days(2));
    assert.notEqual((await get(id)).ownerId, b.id);
    await runTick(db, cfg, days(3, 2));
    const l = await get(id);
    assert.equal(l.ownerId, b.id);
    assert.equal(((await moves(id))[0].meta as { why: string }).why, "no_work");
  });

  test("No response (Contact Attempted), no work for 3 days: moves", async () => {
    const { b, id } = await called("not_answered", "No pickup");
    assert.equal((await get(id)).statusKey, "contact_attempted");
    await runTick(db, cfg, days(3, 2));
    assert.equal((await get(id)).ownerId, b.id);
  });

  test("a new result or remark inside the 3 days: stays", async () => {
    const { a, id } = await called("spoke", "Call tomorrow");
    await logCall(db, a, { leadId: id, outcome: "spoke", statusKey: "contacted", followUpAt: days(3), note: "Asked for fee details" }, cfg, days(2));
    await runTick(db, cfg, days(3, 2));
    assert.equal((await get(id)).ownerId, a.id);
    await runTick(db, cfg, days(5, 1));
    assert.notEqual((await get(id)).ownerId, a.id, "3 days after that last work it moves");
  });

  test("the same remark again does not reset the clock", async () => {
    const { a, b, id } = await called("not_answered", "No pickup");
    await logCall(db, a, { leadId: id, outcome: "not_answered", note: "No pickup" }, cfg, days(2));
    await runTick(db, cfg, days(3, 2));
    assert.equal((await get(id)).ownerId, b.id);
  });

  test("Interested and later stages are not moved by this rule", async () => {
    const a = await member("Asha");
    await member("Bilal");
    const id = await give(a, at(0));
    await logCall(db, a, { leadId: id, outcome: "spoke", statusKey: "interested", followUpAt: days(1), note: "Keen to join" }, cfg, at(1));
    await runTick(db, cfg, days(5));
    assert.equal((await get(id)).ownerId, a.id);
  });
});
