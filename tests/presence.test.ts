import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { getDb, type DB } from "../src/db/index.ts";
import { leads, statuses, teamMembers, type TeamMember } from "../src/db/schema.ts";
import { DEFAULT_SETTINGS, DEFAULT_STATUSES, type CrmSettings } from "../src/lib/defaults.ts";
import { intakeLead } from "../src/lib/intake.ts";
import { endsWithShift, isOnline, isSignedIn } from "../src/lib/presence.ts";
import { presenceOf } from "../src/lib/monitor.ts";
import { istAt } from "../src/lib/time.ts";
import { giveWaitingLeads, runTick } from "../src/lib/tick.ts";
import { takeAssignLock } from "../src/lib/assign.ts";

process.env.DATABASE_URL ??= "postgres://crm:crm@localhost:5432/crm_test";
let db: DB;
const cfg: CrmSettings = structuredClone(DEFAULT_SETTINGS);
cfg.distribution.maxUncalled = 0;
cfg.sla.minutesPerLead = 0;

// Monday 21 Dec 2026, India time. Default shift 10:00 to 18:00, Monday to Saturday.
const mon = (h: number, m = 0) => istAt(new Date("2026-12-21T06:00:00Z"), h * 60 + m);
const tue = (h: number, m = 0) => istAt(new Date("2026-12-22T06:00:00Z"), h * 60 + m);
const shift = { workStart: "10:00", workEnd: "18:00", workDays: [1, 2, 3, 4, 5, 6] };

async function reset() {
  db ??= await getDb();
  await db.execute(sql`truncate notifications, activities, intake_events, audit_log, appointments, applications, leads, routing_rules, settings, team_members, teams restart identity cascade`);
  for (const s of DEFAULT_STATUSES) await db.insert(statuses).values(s).onConflictDoNothing();
}
async function member(name: string, extra: Partial<TeamMember> = {}) {
  const [m] = await db.insert(teamMembers).values({ name, email: `${name.toLowerCase()}@example.test`, role: "counsellor", ...extra }).returning();
  return m;
}
let phoneN = 9200000000;
async function newLead(now: Date) {
  const r = await intakeLead(db, { name: "Student", phone: String(phoneN++), course: "Online MBA" }, { source: "website", cfg, now });
  assert.ok(r.result === "created");
  return (await db.select().from(leads).where(eq(leads.id, r.leadId)))[0];
}

beforeEach(reset);
after(reset);

describe("signed in for today", () => {
  test("a morning sign-in lasts until 6 pm, then ends", () => {
    const m = { ...shift, signedInAt: mon(9, 55) };
    assert.equal(isSignedIn(m, mon(9, 58)), true);
    assert.equal(isOnline(m, mon(9, 58)), false, "signed in early, but leads only from 10:00");
    assert.equal(isOnline(m, mon(10, 0)), true);
    assert.equal(isOnline(m, mon(17, 59)), true);
    assert.equal(isSignedIn(m, mon(18, 0)), false, "6 pm signs them out");
  });
  test("yesterday's sign-in doesn't count today; never signed in is offline", () => {
    assert.equal(isSignedIn({ ...shift, signedInAt: mon(10) }, tue(10, 30)), false);
    assert.equal(isSignedIn({ ...shift, signedInAt: null }, mon(11)), false);
  });
  test("signing in again after 6 pm works until midnight but gets no leads", () => {
    const m = { ...shift, signedInAt: mon(19) };
    assert.equal(isSignedIn(m, mon(20)), true);
    assert.equal(isOnline(m, mon(20)), false);
    assert.equal(isSignedIn(m, tue(10, 5)), false, "must sign in again the next morning");
  });
  test("only lead takers are signed out at shift end, not the owner or admins", () => {
    assert.equal(endsWithShift({ receivesLeads: true, role: "counsellor" }), true);
    assert.equal(endsWithShift({ receivesLeads: true, role: "super_admin" }), false);
    assert.equal(endsWithShift({ receivesLeads: false, role: "counsellor" }), false);
  });
});

describe("who gets new leads", () => {
  test("only the signed-in counsellor gets the lead", async () => {
    await member("Asha", { signedInAt: null });
    const bilal = await member("Bilal", { signedInAt: mon(10) });
    for (let i = 0; i < 3; i++) assert.equal((await newLead(mon(11, i))).ownerId, bilal.id);
  });
  test("break and meeting still get leads when signed in", async () => {
    const asha = await member("Asha", { signedInAt: mon(10), availability: "break" });
    assert.equal((await newLead(mon(11))).ownerId, asha.id);
  });
  test("nobody signed in: the lead waits, then goes to the first one who signs in", async () => {
    const asha = await member("Asha");
    const lead = await newLead(mon(11));
    assert.equal(lead.ownerId, null);
    await runTick(db, cfg, mon(11, 5));
    assert.equal((await db.select().from(leads).where(eq(leads.id, lead.id)))[0].ownerId, null, "the tick doesn't give it to someone signed out");
    await db.update(teamMembers).set({ signedInAt: mon(11, 10) }).where(eq(teamMembers.id, asha.id));
    const given = await db.transaction(async (tx) => {
      await takeAssignLock(tx as unknown as DB);
      return giveWaitingLeads(tx as unknown as DB, cfg, mon(11, 10));
    });
    assert.deepEqual(given, [lead.id]);
    assert.equal((await db.select().from(leads).where(eq(leads.id, lead.id)))[0].ownerId, asha.id);
  });
  test("after 6 pm nobody gets leads, even if still signed in from the morning", async () => {
    await member("Asha", { signedInAt: mon(10) });
    assert.equal((await newLead(mon(18, 30))).ownerId, null);
  });
  test("a backup person must be signed in too", async () => {
    const boss = await member("Boss", { role: "team_leader", receivesLeads: false, signedInAt: null });
    const c = { ...cfg, distribution: { ...cfg.distribution, fallbackIds: [boss.id] } };
    const r = await intakeLead(db, { name: "Student", phone: String(phoneN++) }, { source: "website", cfg: c, now: mon(11) });
    assert.ok(r.result === "created");
    assert.equal((await db.select().from(leads).where(eq(leads.id, r.leadId)))[0].ownerId, null);
  });
  test("with the setting off, everyone active gets leads as before", async () => {
    const asha = await member("Asha", { signedInAt: null });
    const c = { ...cfg, distribution: { ...cfg.distribution, onlySignedIn: false } };
    const r = await intakeLead(db, { name: "Student", phone: String(phoneN++) }, { source: "website", cfg: c, now: mon(11) });
    assert.ok(r.result === "created");
    assert.equal((await db.select().from(leads).where(eq(leads.id, r.leadId)))[0].ownerId, asha.id);
  });
});

describe("team view", () => {
  test("on shift but not signed in shows as not signed in", async () => {
    const m = await member("Asha", { signedInAt: null });
    assert.equal(presenceOf(m, undefined, cfg.monitoring, mon(11)).state, "signed_out");
    const signed = { ...m, signedInAt: mon(10) };
    assert.notEqual(presenceOf(signed, undefined, cfg.monitoring, mon(11)).state, "signed_out");
  });
});
