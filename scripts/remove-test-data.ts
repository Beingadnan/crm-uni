/**
 * Removes test data from the database: every login on @example.test, every partner named "TEST …",
 * every student named "TEST …" or brought by a test partner or listed in the testData row, the
 * TEST team, TEST courses and the TEST ad spend. Real students that a test login owned are kept and
 * moved to Unassigned, so the real counsellors get them.
 *
 *   node --env-file=.env.local scripts/remove-test-data.ts            dry run: counts, then undoes everything
 *   node --env-file=.env.local scripts/remove-test-data.ts --commit   removes for real
 *   --also-lead=<uuid> (repeatable) adds named students to the removal.
 */
import pg from "pg";

const commit = process.argv.includes("--commit");
const alsoLeads = process.argv.filter((a) => a.startsWith("--also-lead=")).map((a) => a.slice(12)).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const report: [string, number][] = [];
const run = async (label: string, q: string, params: unknown[] = []) => {
  const r = await c.query(q, params);
  if (r.rowCount) report.push([label, r.rowCount]);
};

try {
  await c.query("begin");
  await c.query(`create temp table m on commit drop as select id from team_members where email like '%@example.test' and role <> 'super_admin'`);
  await c.query(`create temp table p on commit drop as select id from partners where name ilike 'test %' or company ilike 'test %'`);
  await c.query(`insert into m select id from team_members where partner_id in (select id from p) and id not in (select id from m)`);
  await c.query(`create temp table l on commit drop as
    select id from leads where name ilike 'test %' or partner_id in (select id from p)
      or id::text in (select jsonb_array_elements_text(coalesce((select value->'leads' from settings where key = 'testData'), '[]'::jsonb)))
      or id = any($1::uuid[])`, [alsoLeads]);
  await c.query(`create temp table t on commit drop as select id from teams where name ilike 'test %'
      or id::text in (select jsonb_array_elements_text(coalesce((select value->'teams' from settings where key = 'testData'), '[]'::jsonb)))`);

  // Children of test students, deepest first.
  await run("document versions", `delete from document_versions where document_id in (select id from lead_documents where lead_id in (select id from l))`);
  await run("documents", `delete from lead_documents where lead_id in (select id from l)`);
  await run("applications", `delete from applications where lead_id in (select id from l)`);
  await run("partner payments", `delete from partner_payments where partner_id in (select id from p) or payout_id in (select id from partner_payouts where lead_id in (select id from l))`);
  await run("partner commission rows", `delete from partner_payouts where lead_id in (select id from l) or partner_id in (select id from p)`);
  await run("partner requests", `delete from partner_requests where lead_id in (select id from l) or partner_id in (select id from p)`);
  await run("task comments", `delete from task_comments where author_id in (select id from m) or task_id in (select id from tasks where lead_id in (select id from l) or assignee_id in (select id from m) or created_by in (select id from m))`);
  await run("tasks", `delete from tasks where lead_id in (select id from l) or assignee_id in (select id from m) or created_by in (select id from m)`);
  await run("help requests", `delete from help_requests where lead_id in (select id from l) or requester_id in (select id from m)`);
  await run("appointments", `delete from appointments where lead_id in (select id from l) or owner_id in (select id from m)`);
  await run("automation runs", `delete from automation_runs where lead_id in (select id from l)`);
  await run("payments", `delete from payments where lead_id in (select id from l)`);
  await run("notifications", `delete from notifications where lead_id in (select id from l) or member_id in (select id from m)`);
  await run("duplicate dismissals", `delete from duplicate_dismissals where a_id in (select id from l) or b_id in (select id from l) or "by" in (select id from m)`);
  await run("timeline events", `delete from activities where lead_id in (select id from l)`);
  await run("intake events", `delete from intake_events where lead_id in (select id from l) or idempotency_key like 'test-%'`);
  await run("real students moved to Unassigned", `update leads set owner_id = null where owner_id in (select id from m) and id not in (select id from l)`);
  await run("students", `delete from leads where id in (select id from l)`);

  // What test logins left on real records: unlink, or remove their own rows.
  await run("timeline events by test logins (unlinked)", `update activities set actor_id = null where actor_id in (select id from m)`);
  for (const [tbl, col] of [
    ["applications", "created_by"], ["lead_documents", "uploaded_by"], ["lead_documents", "verified_by"], ["document_versions", "uploaded_by"],
    ["appointments", "created_by"], ["automations", "created_by"], ["tasks", "done_by"], ["help_requests", "responded_by"], ["payments", "recorded_by"],
    ["partner_payouts", "approved_by"], ["partner_payouts", "updated_by"], ["partner_payments", "created_by"], ["partner_requests", "responded_by"], ["imports", "by_id"],
  ]) await run(`${tbl}.${col} unlinked`, `update ${tbl} set ${col} = null where ${col} in (select id from m)`);
  await run("announcements by test logins", `delete from announcements where created_by in (select id from m) or team_id in (select id from t)`);
  await run("availability log", `delete from availability_log where member_id in (select id from m)`);
  await run("targets", `delete from targets where member_id in (select id from m)`);
  await run("audit log", `delete from audit_log where actor_id in (select id from m) or entity_id in (select id::text from l union select id::text from p)`);
  await run("team leaders unlinked", `update teams set leader_id = null where leader_id in (select id from m)`);
  await run("test logins", `delete from team_members where id in (select id from m)`);
  await run("partners", `delete from partners where id in (select id from p)`);
  await run("teams", `delete from teams where id in (select id from t)`);
  await run("TEST courses", `delete from courses where name ilike 'test %' and id not in (select course_id from applications where course_id is not null)`);
  await run("TEST ad spend", `delete from ad_spend where campaign = 'TEST campaign'`);
  await run("testData record", `delete from settings where key = 'testData'`);

  await c.query(commit ? "commit" : "rollback");
  console.log(commit ? "REMOVED:" : "DRY RUN (nothing changed):");
  for (const [k, n] of report) console.log(`  ${k}: ${n}`);
} catch (e) {
  await c.query("rollback");
  console.error("Stopped, nothing changed:", (e as Error).message);
  process.exitCode = 1;
} finally {
  await c.end();
}
