import { neon } from "@neondatabase/serverless";
const q = neon(process.env.DATABASE_URL);
console.log(await q`select key,label,needs_reason from statuses where key in ('application_submitted','documents_verified','admitted','lost')`);
console.log(await q`select key, value from settings where key in ('sla','distribution','monitoring')`);
console.log(await q`select count(*) from team_members where work_end='19:00'`);
