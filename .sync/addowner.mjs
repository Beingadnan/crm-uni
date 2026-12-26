import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const email = 'director@successmentorix.com';
const ex = (await c.query(`select id, role, active from team_members where lower(email) = $1`, [email])).rows;
if (ex.length) {
  await c.query(`update team_members set role = 'super_admin', active = true, receives_leads = false, deleted_at = null where id = $1`, [ex[0].id]);
  console.log('updated existing', ex[0].role, '-> super_admin');
} else {
  const r = await c.query(`insert into team_members (name, email, role, receives_leads) values ('Director', $1, 'super_admin', false) returning id, role, receives_leads`, [email]);
  console.log('added', JSON.stringify(r.rows[0]));
}
console.log(JSON.stringify((await c.query(`select name, email, role, active, receives_leads from team_members order by created_at`)).rows));
await c.end();
