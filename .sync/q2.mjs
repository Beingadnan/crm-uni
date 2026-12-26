import { neon } from "@neondatabase/serverless";
const q = neon(process.env.DATABASE_URL);
console.log(await q`update settings set value = jsonb_set(value, '{reassignAfterMinutes}', '180'), updated_at = now() where key = 'sla' returning value`);
