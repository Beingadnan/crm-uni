import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { getDb, type DB } from "../src/db/index.ts";
import { activities, leads, statuses, teamMembers } from "../src/db/schema.ts";
import { DEFAULT_SETTINGS, DEFAULT_STATUSES, type CrmSettings } from "../src/lib/defaults.ts";
import { intakeLead } from "../src/lib/intake.ts";

process.env.DATABASE_URL ??= "postgres://crm:crm@localhost:5432/crm_test";
let db: DB;
const cfg: CrmSettings = structuredClone(DEFAULT_SETTINGS);
cfg.distribution.onlySignedIn = false;
const now = new Date("2026-12-21T06:00:00Z"); // Monday 11:30 India time

async function reset() {
  db ??= await getDb();
  await db.execute(sql`truncate notifications, activities, intake_events, audit_log, appointments, applications, leads, routing_rules, settings, team_members, teams restart identity cascade`);
  for (const s of DEFAULT_STATUSES) await db.insert(statuses).values(s).onConflictDoNothing();
  await db.insert(teamMembers).values({ name: "Asha", email: "asha@example.test", role: "counsellor", workStart: "00:00", workEnd: "23:59", workDays: [0, 1, 2, 3, 4, 5, 6] });
}
beforeEach(reset);
after(reset);

test("the same student uploaded again with another university: one student, new interest on the timeline", async () => {
  const first = await intakeLead(db, { name: "Adnan Khan", phone: "9142108321", course: "BBA", university: "Amity" }, { source: "import", cfg, now });
  assert.equal(first.result, "created");
  const later = new Date(now.getTime() + 3 * 86_400_000);
  const second = await intakeLead(db, { name: "Adnan Khan", phone: "9142108321", course: "BBA", university: "Uttaranchal" }, { source: "import", cfg, now: later });
  assert.equal(second.result, "repeat");
  assert.ok(first.result === "created" && second.result === "repeat");
  assert.equal(second.leadId, first.leadId, "joins the same student");
  const all = await db.select().from(leads);
  assert.equal(all.length, 1, "no second student");
  assert.equal(all[0].university, "Amity", "saved details are not overwritten");
  assert.equal(all[0].enquiryCount, 2);
  const [re] = await db.select().from(activities).where(and(eq(activities.leadId, first.leadId), eq(activities.type, "re_enquiry")));
  assert.match(re.body ?? "", /Now asking about Uttaranchal \(saved: Amity\)/);
});
