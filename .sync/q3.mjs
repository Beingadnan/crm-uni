import { neon } from "@neondatabase/serverless";
const q = neon(process.env.DATABASE_URL);
console.log(await q`select m.role, m.receives_leads, count(l.id) filter (where not s.is_closed) open_leads, string_agg(case when not s.is_closed then l.name end, ', ') names from team_members m left join leads l on l.owner_id=m.id left join statuses s on s.key=l.status_key where m.role='super_admin' group by 1,2`);
