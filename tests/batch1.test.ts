import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { getDb, type DB } from "../src/db/index.ts";
import { activities, leads, statuses, targets, teamMembers, type TeamMember } from "../src/db/schema.ts";
import { DEFAULT_SETTINGS, DEFAULT_STATUSES, type CrmSettings } from "../src/lib/defaults.ts";
import { snoozeTime } from "../src/lib/format.ts";
import { intakeLead } from "../src/lib/intake.ts";
import { bulkStage, changeStage, logCall, nextLeadFor } from "../src/lib/leadActions.ts";
import { deleteMember } from "../src/lib/members.ts";
import { actorOf, DEFAULT_ROLE_PERMISSIONS, type Actor } from "../src/lib/permissions.ts";
import { heatOf, rescoreAll, scoreLead } from "../src/lib/score.ts";
import { monthBounds, monthKey, monthProgress, saveTarget } from "../src/lib/targets.ts";
import { istAt } from "../src/lib/time.ts";
import { runTick } from "../src/lib/tick.ts";

process.env.DATABASE_URL ??= "postgres://crm:crm@localhost:5432/crm_test";
const db: DB = await getDb();
after(async () => {
  await db.execute(sql`truncate targets, activities, leads, team_members restart identity cascade`);
});

const cfg: CrmSettings = structuredClone(DEFAULT_SETTINGS);
// These tests are about routing and timing, not sign-in (tests/presence.test.ts covers that).
cfg.distribution.onlySignedIn = false;
const MON_11 = istAt(new Date("2026-12-21T06:00:00Z"), 11 * 60);
const shift = { workStart: "00:00", workEnd: "23:59", workDays: [0, 1, 2, 3, 4, 5, 6] };
let phoneN = 9700000000;

beforeEach(async () => {
  await db.execute(
    sql`truncate targets, partner_payouts, payments, partners, notifications, activities, intake_events, audit_log, imports, leads, routing_rules, settings, team_members, teams restart identity cascade`,
  );
  for (const s of DEFAULT_STATUSES) await db.insert(statuses).values(s).onConflictDoUpdate({ target: statuses.key, set: { needsReason: s.needsReason } });
});

async function member(name: string, extra: Partial<TeamMember> = {}): Promise<Actor> {
  const [m] = await db.insert(teamMembers).values({ name, email: `${name.toLowerCase()}@x.test`, role: "counsellor", receivesLeads: true, ...shift, ...extra }).returning();
  return actorOf(m);
}
const add = async () => {
  const r = await intakeLead(db, { name: "Batch Lead", phone: String(phoneN++), course: "Online MBA" }, { source: "website", cfg, now: MON_11 });
  return r.result === "created" ? r.leadId : "";
};
const get = async (id: string) => (await db.select().from(leads).where(eq(leads.id, id)))[0];

describe("reasons for lost leads", () => {
  test("closing stages ask why; the reason is saved, shown in history and cleared when reopened", async () => {
    const a = await member("Asha");
    const id = await add();
    await assert.rejects(changeStage(db, a, id, "lost", null, MON_11, { cfg }), /Pick why/);
    await assert.rejects(changeStage(db, a, id, "lost", null, MON_11, { cfg, reason: "Made up" }), /from the list/);
    await changeStage(db, a, id, "lost", null, MON_11, { cfg, reason: "Chose another university" });
    assert.equal((await get(id)).closeReason, "Chose another university");
    const [h] = await db.select().from(activities).where(sql`${activities.leadId} = ${id} and ${activities.type} = 'status_change'`);
    assert.match(h.body ?? "", /Chose another university/);
    await changeStage(db, a, id, "contacted", new Date(MON_11.getTime() + 86_400_000), MON_11, { cfg });
    assert.equal((await get(id)).closeReason, null);
  });

  test("bulk moves need the reason too; the no-answer close records its own reason", async () => {
    const a = await member("Asha");
    const ids = [await add(), await add()];
    assert.equal(await bulkStage(db, a, ids, "not_interested", MON_11), 0);
    assert.equal(await bulkStage(db, a, ids, "not_interested", MON_11, "Fees too high"), 2);
    const quiet = await add();
    for (let i = 0; i < cfg.cadence.afterFailedCall.length + 1; i++) await logCall(db, a, { leadId: quiet, outcome: "not_answered", note: "Rang, no answer" }, cfg, MON_11);
    const q = await get(quiet);
    assert.equal(q.statusKey, cfg.cadence.closeStatus);
    assert.equal(q.closeReason, "No response after many tries");
  });
});

describe("lead score", () => {
  test("engaged, interested, repeat enquirers score Hot; closed and unreachable score low", () => {
    const now = MON_11;
    const s = (key: string) => DEFAULT_STATUSES.find((x) => x.key === key)!;
    const base = { attempts: 1, enquiryCount: 1, priority: "medium" as const, lastActivityAt: now, nextFollowUpAt: null, firstContactedAt: now, email: null, course: "MBA" };
    const hot = scoreLead({ ...base, enquiryCount: 2, priority: "high" }, s("interested"), now);
    assert.equal(heatOf(hot.score), "hot");
    assert.ok(hot.why.some((w) => /enquired 2 times/.test(w)));
    assert.equal(scoreLead(base, s("lost"), now).score, 0);
    const cold = scoreLead({ ...base, attempts: 5, firstContactedAt: null, lastActivityAt: null }, s("contact_attempted"), now);
    assert.equal(heatOf(cold.score), "cold");
  });

  test("actions and the tick keep stored scores fresh", async () => {
    const a = await member("Asha");
    const id = await add();
    await logCall(db, a, { leadId: id, outcome: "spoke", note: "Talked about the course", statusKey: "interested", followUpAt: new Date(MON_11.getTime() + 86_400_000), priority: "high" }, cfg, MON_11);
    const after1 = (await get(id)).score;
    assert.ok(after1 >= 50, `score ${after1}`);
    await db.update(leads).set({ score: 0 }).where(eq(leads.id, id));
    const t = await runTick(db, cfg, MON_11);
    assert.equal(t.rescored, 1);
    assert.equal((await get(id)).score, after1);
    assert.equal(await rescoreAll(db, MON_11), 0);
  });
});

describe("monthly targets", () => {
  test("progress counts admissions in the month and calls logged", async () => {
    const a = await member("Asha");
    const month = monthKey(MON_11);
    assert.equal(month, "2026-12");
    const { from, to } = monthBounds(month);
    assert.equal(from.toISOString(), "2026-11-30T18:30:00.000Z");
    assert.equal(to.toISOString(), "2026-12-31T18:30:00.000Z");
    await saveTarget(db, a.id, month, 4, 200, MON_11, 0, 15, 6);
    const id = await add();
    await logCall(db, a, { leadId: id, outcome: "spoke", note: "Talked about the course", statusKey: "contacted", followUpAt: new Date(MON_11.getTime() + 86_400_000) }, cfg, MON_11);
    await changeStage(db, a, id, "admitted", new Date(MON_11.getTime() + 86_400_000), MON_11, { cfg });
    const [p] = await monthProgress(db, month, [a.id]);
    assert.deepEqual(p, { memberId: a.id, admissionsTarget: 4, callsTarget: 200, dailyCallsTarget: 0, dailyFollowUpsTarget: 15, applicationsTarget: 6, admissions: 1, calls: 1, applications: 0 });
    await saveTarget(db, a.id, month, 0, 0);
    assert.equal((await db.select().from(targets)).length, 0);
  });
});

describe("snooze", () => {
  test("tomorrow and next week land at 11 am India time", () => {
    const t = snoozeTime("tomorrow", MON_11);
    assert.equal(t.toISOString(), "2026-12-22T05:30:00.000Z");
    assert.equal(snoozeTime("week", MON_11).toISOString(), "2026-12-28T05:30:00.000Z");
    assert.equal(snoozeTime("2h", MON_11).getTime() - MON_11.getTime(), 2 * 3_600_000);
  });
});

describe("notes from 23 Dec", () => {
  test("Excel import reads the first sheet by its header row", async () => {
    const { readFileSync } = await import("node:fs");
    const { readXlsx } = await import("../src/lib/xlsx.ts");
    const b = readFileSync(new URL("./fixture-leads.xlsx", import.meta.url));
    const { headers, rows } = await readXlsx(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    assert.deepEqual(headers, ["Name", "Mobile", "Course", "City", "Notes"]);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[0], { Name: "Riya & Sons", Mobile: "9812345678", Course: "Online MBA", City: "Pune", Notes: "said <yes>" });
    assert.equal(rows[1].Mobile, "9898989898");
    assert.equal(rows[2].Name, "हिंदी नाम");
    assert.equal(rows[2].Notes, "TRUE");
    await assert.rejects(readXlsx(new TextEncoder().encode("name,phone\na,1").buffer as ArrayBuffer));
  });

  test("after a call, the next student is the oldest uncalled one, then the most overdue", async () => {
    const a = await member("Asha");
    const ids = [await add(), await add(), await add()];
    for (const id of ids) await db.update(leads).set({ ownerId: a.id }).where(eq(leads.id, id));
    await db.update(leads).set({ assignedAt: new Date(MON_11.getTime() - 3_600_000) }).where(eq(leads.id, ids[2]));
    const next = await nextLeadFor(db, a.id, ids[0], MON_11);
    assert.equal(next?.id, ids[2]);
    await db.update(leads).set({ attempts: 1, firstContactedAt: MON_11, nextFollowUpAt: new Date(MON_11.getTime() + 86_400_000) }).where(sql`${leads.id} in (${ids[1]}, ${ids[2]})`);
    assert.equal(await nextLeadFor(db, a.id, ids[0], MON_11), null);
    await db.update(leads).set({ nextFollowUpAt: new Date(MON_11.getTime() - 60_000) }).where(eq(leads.id, ids[1]));
    assert.equal((await nextLeadFor(db, a.id, ids[0], MON_11))?.id, ids[1]);
  });

  test("nobody holds more than the set number of uncalled new leads; the rest go to others or wait", async () => {
    const c2 = { ...cfg, distribution: { ...cfg.distribution, mode: "round_robin" as const, maxUncalled: 2 } };
    const a = await member("Asha");
    const b = await member("Bilal");
    const got: (string | null)[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await intakeLead(db, { name: `Cap ${i}`, phone: String(phoneN++) }, { source: "website", cfg: c2, now: MON_11 });
      got.push(r.result === "rejected" ? "rejected" : (await get(r.leadId!)).ownerId);
    }
    assert.equal(got.filter((x) => x === a.id).length, 2);
    assert.equal(got.filter((x) => x === b.id).length, 2);
    assert.equal(got.filter((x) => x === null).length, 1);
  });

  test("owner deletes an employee: students and sessions move, sign-in is closed, history kept", async () => {
    const [ownerRow] = await db.insert(teamMembers).values({ name: "Owner", email: "owner@x.test", role: "super_admin", ...shift }).returning();
    const owner = actorOf(ownerRow);
    const a = await member("Asha");
    const b = await member("Bilal");
    const id = await add();
    await db.update(leads).set({ ownerId: a.id }).where(eq(leads.id, id));
    await assert.rejects(deleteMember(db, a, b.id, a.id), /Only the owner/);
    await assert.rejects(deleteMember(db, owner, owner.id, a.id), /yourself/);
    const r = await deleteMember(db, owner, a.id, b.id, MON_11);
    assert.equal(r.leads, 1);
    assert.equal((await get(id)).ownerId, b.id);
    const [gone] = await db.select().from(teamMembers).where(eq(teamMembers.id, a.id));
    assert.equal(gone.active, false);
    assert.ok(gone.deletedAt);
    assert.match(gone.email, /@removed\.invalid$/);
    assert.equal(gone.name, "Asha");
    await assert.rejects(deleteMember(db, owner, a.id, b.id), /not found/);
  });

  test("team leaders can delete leads, only in their own team", () => {
    assert.ok(DEFAULT_ROLE_PERMISSIONS.team_leader.includes("leads.delete"));
    assert.ok(!DEFAULT_ROLE_PERMISSIONS.counsellor.includes("leads.delete"));
  });
});
