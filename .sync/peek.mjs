import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
console.log(JSON.stringify((await c.query(`select ref, name, source, created_at::date d from leads`)).rows));
console.log(JSON.stringify((await c.query(`select title from tasks`)).rows));
await c.end();
