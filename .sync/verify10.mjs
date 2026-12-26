import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const q = async (s) => (await c.query(s)).rows;
console.log('members', JSON.stringify(await q(`select name, role, active from team_members order by name`)));
console.log('leads', (await q(`select count(*)::int n from leads`))[0].n, 'partners', (await q(`select count(*)::int n from partners`))[0].n);
console.log('junk status', (await q(`select count(*)::int n from statuses where key='junk'`))[0].n);
console.log('junk outcome', (await q(`select count(*)::int n from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname='call_outcome' and e.enumlabel='junk'`))[0].n);
console.log('cols', (await q(`select string_agg(column_name, ',') s from information_schema.columns where table_name='leads' and column_name in ('call_deadline_at','first_call_at','last_work_at','auto_transferred_at')`))[0].s);
await c.end();
