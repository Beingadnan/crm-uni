import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
console.log(JSON.stringify((await c.query(`select id, ref, name from leads where ref in (32, 34)`)).rows));
await c.end();
