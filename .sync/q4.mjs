import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL);
const t = await sql`select table_name from information_schema.tables where table_schema='public' and table_name in ('help_requests','task_comments','document_versions','partner_payments','partner_requests') order by 1`;
const c = await sql`select table_name, column_name from information_schema.columns where table_schema='public' and ((table_name='applications' and column_name in ('ref','deadline','offer_type')) or (table_name='tasks' and column_name in ('ref','blocker','series_id')) or (table_name='partner_payouts' and column_name in ('calculated_paise','approved_at')) or (table_name='targets' and column_name='daily_calls')) order by 1,2`;
const e = await sql`select t.typname, string_agg(e.enumlabel, ',' order by e.enumsortorder) v from pg_type t join pg_enum e on e.enumtypid=t.oid where t.typname in ('task_status','payout_status','application_status') group by 1`;
const n = await sql`select (select count(*) from leads)::int leads, (select count(*) from tasks)::int tasks, (select count(*) from applications)::int apps`;
console.log(JSON.stringify({ tables: t.map(r=>r.table_name), cols: c.map(r=>r.table_name+'.'+r.column_name), enums: e, counts: n[0] }, null, 1));
