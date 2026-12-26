import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const q = async (s) => (await c.query(s)).rows;
console.log(await q(`select enum_range(null::priority)::text as p`));
console.log(await q(`select table_name, column_name from information_schema.columns where (table_name,column_name) in (('notifications','ref_id'),('tasks','escalated_at'),('applications','deadline_alerted'),('targets','daily_follow_ups'),('targets','applications'))`));
console.log(await q(`select to_regclass('public.announcements') as t, (select count(*) from leads) as leads, (select count(*) from applications) as apps`));
await c.end();
