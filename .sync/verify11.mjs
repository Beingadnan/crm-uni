import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
console.log((await c.query(`select count(*)::int n from information_schema.columns where table_name='team_members' and column_name='signed_in_at'`)).rows[0].n);
await c.end();
