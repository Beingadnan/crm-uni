import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const keep = ['beingadnankhan678@gmail.com','director@successmentorix.com','shadmaan@successmentorix.com','riya.bist@successmentorix.com','utkarsh@successmentorix.com'];
const out = [];
try {
  await c.query('begin');
  for (const [label, q] of [
    ['applications', 'delete from applications'],
    ['tasks', 'delete from tasks'],
    ['notifications', 'delete from notifications'],
    ['automation runs', 'delete from automation_runs'],
    ['history', 'delete from activities'],
    ['audit log', 'delete from audit_log'],
    ['students', 'delete from leads'],
  ]) { const r = await c.query(q); out.push(`${label}: ${r.rowCount}`); }
  const gone = (await c.query(`select id from team_members where lower(email) <> all($1::text[])`, [keep])).rows.map(r => r.id);
  if (gone.length) {
    await c.query(`update automations set created_by = null where created_by = any($1::uuid[])`, [gone]).catch(() => {});
    const r = await c.query(`delete from team_members where id = any($1::uuid[])`, [gone]);
    out.push(`removed employee records: ${r.rowCount}`);
  }
  await c.query('commit');
  console.log('DONE ' + out.join(', '));
} catch (e) { await c.query('rollback'); console.log('ROLLED BACK, nothing changed: ' + e.message); }
const t = (await c.query(`select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' and table_name not like '__drizzle%' order by 1`)).rows.map(r=>r.table_name);
const left = [];
for (const n of t) { const r = await c.query(`select count(*)::int n from "${n}"`); if (r.rows[0].n) left.push(`${n}=${r.rows[0].n}`); }
console.log('LEFT ' + left.join('  '));
console.log(JSON.stringify((await c.query(`select name, role from team_members order by created_at`)).rows));
await c.end();
