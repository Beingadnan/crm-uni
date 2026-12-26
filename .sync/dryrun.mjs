import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const q = async (s) => (await c.query(s)).rows;
const tm = await q(`select id, name, email, role, partner_id from team_members order by created_at`);
console.log('MEMBERS', tm.map(m => `${m.name} <${m.email}> ${m.role}`).join(' | '));
const testM = tm.filter(m => /@example\.test$/.test(m.email) || /^test/i.test(m.name)).map(m => m.id);
console.log('test members', testM.length, 'of', tm.length);
const [{ v }] = await q(`select coalesce((select value from settings where key='testData'), 'null'::jsonb) as v`);
console.log('testData row', v ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Array.isArray(x) ? x.length : x])) : null);
const leads = await q(`select l.id, l.name, l.source, l.owner_id, l.created_at from leads l`);
const ids = new Set(testM);
const named = leads.filter(l => /^test /i.test(l.name));
const ownedNotNamed = leads.filter(l => !/^test /i.test(l.name) && ids.has(l.owner_id));
const listed = new Set(v?.leads ?? []);
console.log('leads total', leads.length, '| named TEST', named.length, '| in testData list', leads.filter(l => listed.has(l.id)).length);
console.log('owned by test logins but NOT named TEST and NOT in list:', ownedNotNamed.filter(l => !listed.has(l.id)).map(l => `${l.name} (${l.source}, ${l.created_at.toISOString().slice(0,10)})`).join(' | ') || 'none');
console.log('leads not test at all:', leads.filter(l => !/^test /i.test(l.name) && !ids.has(l.owner_id) && !listed.has(l.id)).map(l => `${l.name} (${l.source})`).join(' | ') || 'none');
const parts = await q(`select name, company from partners`);
console.log('partners', parts.map(p => p.company || p.name).join(' | '));
for (const t of ['announcements','task_comments','partner_payments','partner_requests','help_requests','document_versions','applications','lead_documents','payments','tasks','teams']) {
  try { const [{ n }] = await q(`select count(*)::int n from ${t}`); console.log(t, n); } catch (e) { console.log(t, 'ERR', e.message); }
}
await c.end();
