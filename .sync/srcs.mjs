import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
console.log(JSON.stringify((await c.query(`select source, source_detail, count(*)::int n from leads group by 1,2`)).rows));
await c.end();
