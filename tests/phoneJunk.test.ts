import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { sql } from "drizzle-orm";
import { getDb, type DB } from "../src/db/index.ts";
import { leads, statuses, teamMembers } from "../src/db/schema.ts";
import { DEFAULT_SETTINGS, DEFAULT_STATUSES } from "../src/lib/defaults.ts";
import { intakeLead } from "../src/lib/intake.ts";
import { logCall } from "../src/lib/leadActions.ts";
import { actorOf, DEFAULT_ROLE_PERMISSIONS } from "../src/lib/permissions.ts";
import { leadWhere } from "../src/lib/server/leadQuery.ts";
import { maskActivity, maskDigits, maskLead, seesPhone } from "../src/lib/sourceAccess.ts";
import { isMaskedPhone } from "../src/lib/format.ts";

process.env.DATABASE_URL ??= "postgres://crm:crm@localhost:5432/crm_test";
let db: DB;
const cfg = structuredClone(DEFAULT_SETTINGS);
// These tests are about routing and timing, not sign-in (tests/presence.test.ts covers that).
cfg.distribution.onlySignedIn = false;
const reset = async () => {
  db ??= await getDb();
  await db.execute(sql`truncate notifications, activities, intake_events, leads, settings, team_members, teams restart identity cascade`);
  for (const s of DEFAULT_STATUSES) await db.insert(statuses).values(s).onConflictDoNothing();
};
beforeEach(reset);
after(reset);

test("numbers are hidden from counsellors, not from the owner and admins", () => {
  assert.equal(maskDigits("9812345678"), "98XXXXX678");
  assert.ok(isMaskedPhone(maskDigits("9812345678")));
  assert.equal(maskDigits(null), null);
  const l = { phone: "9812345678", whatsapp: "9811111111", parentPhone: "9822222222", phoneRaw: "+91 98123 45678" };
  assert.deepEqual(maskLead(l, false), { phone: "98XXXXX678", whatsapp: "98XXXXX111", parentPhone: "98XXXXX222", phoneRaw: "Hidden" });
  assert.deepEqual(maskLead(l, true), l);
  const edit = maskActivity({ type: "edited", meta: { before: { phone: "9812345678", city: "Pune" } } }, false);
  assert.deepEqual(edit.meta, { before: { phone: "98XXXXX678", city: "Pune" } });
  assert.equal(seesPhone(actorOf({ role: "counsellor" } as never, DEFAULT_ROLE_PERMISSIONS.counsellor)), false);
  assert.equal(seesPhone(actorOf({ role: "admin" } as never, DEFAULT_ROLE_PERMISSIONS.admin)), true);
  assert.equal(seesPhone(actorOf({ role: "super_admin" } as never)), true);
  assert.equal(seesPhone(actorOf({ role: "team_leader" } as never, DEFAULT_ROLE_PERMISSIONS.team_leader)), false);
});

test("Junk is a stage; junk leads have their own tab and stay out of Not converted", async () => {
  const [m] = await db.insert(teamMembers).values({ name: "Asha", email: "asha@x.test", role: "counsellor" }).returning();
  const a = actorOf(m, DEFAULT_ROLE_PERMISSIONS.counsellor);
  const r = await intakeLead(db, { name: "Junk Student", phone: "9123456780" }, { source: "website", cfg, ownerId: a.id });
  assert.ok(r.result === "created");
  // The red Junk button in "How did the call go?" moves it to Junk.
  await logCall(db, a, { leadId: r.leadId, outcome: "junk", note: "Not a real enquiry" }, cfg);
  const [l] = await db.select().from(leads);
  assert.equal(l.statusKey, "junk");
  assert.equal(l.nextFollowUpAt, null);
  const junk = await db.select({ id: leads.id }).from(leads).where(await leadWhere(db, a, { view: "junk" }, { mine: true }));
  assert.deepEqual(junk.map((x) => x.id), [r.leadId]);
  const lost = await db.select({ id: leads.id }).from(leads).where(await leadWhere(db, a, { view: "lost" }, { mine: true }));
  assert.equal(lost.length, 0);
});
