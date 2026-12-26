import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const t = (await c.query(`select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' and table_name not like '__drizzle%' order by 1`)).rows.map(r=>r.table_name);
const out = [];
for (const n of t) { const r = await c.query(`select count(*)::int n from "${n}"`); if (r.rows[0].n) out.push(`${n}=${r.rows[0].n}`); }
console.log(out.join('  '));
console.log(JSON.stringify((await c.query(`select name, email, role, active, deleted_at is not null as deleted from team_members order by created_at`)).rows));
await c.end();
