import { getDb } from "../src/db/index.ts";
import { applicationSummary, callingSummary, leadAgeing, partnerFinance, taskSummary, teamComparison } from "../src/lib/reportsMore.ts";
import { partnerStats } from "../src/lib/partners.ts";
import { workloadOf } from "../src/lib/members.ts";
import { sql } from "drizzle-orm";
const db = await getDb();
const r = { from: new Date(Date.now() - 30 * 86400000), to: new Date() };
const ids = (await db.execute(sql`select id from team_members where active limit 5`) as unknown as { rows: { id: string }[] }).rows.map((x) => x.id);
const pids = (await db.execute(sql`select id from partners limit 5`) as unknown as { rows: { id: string }[] }).rows.map((x) => x.id);
const out = {
  calling: await callingSummary(db, "all", r),
  ageing: await leadAgeing(db, "all"),
  apps: (await applicationSummary(db, "all", r)).length,
  tasks: await taskSummary(db, "all", r),
  teams: (await teamComparison(db, r)).length,
  partners: (await partnerFinance(db, r)).partners.length,
  partnerStats: (await partnerStats(db, pids)).size,
  workload: (await workloadOf(db, ids)).size,
};
console.log(JSON.stringify(out));
process.exit(0);
