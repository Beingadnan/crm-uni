/**
 * Imports an Excel (.xlsx) file the same way the Import page does, for a one-off load from a laptop.
 *   node --env-file=.env.local scripts/import-file.ts <file.xlsx> --as <owner email> [--assign auto|file] [--source import]
 * Reads the first sheet, matches the columns like the Import page, and runs the same import code.
 */
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../src/db/index.ts";
import { rolePermissions, teamMembers } from "../src/db/schema.ts";
import { guessColumns } from "../src/lib/importFields.ts";
import { importRows } from "../src/lib/importRows.ts";
import { actorOf, can } from "../src/lib/permissions.ts";
import { readXlsx } from "../src/lib/xlsx.ts";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && !args[args.indexOf(a) - 1]?.startsWith("--"));
const opt = (k: string, d = "") => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const as = opt("as").toLowerCase();
if (!file || !as) {
  console.error("Usage: node --env-file=.env.local scripts/import-file.ts <file.xlsx> --as <email> [--assign auto|file] [--source import]");
  process.exit(1);
}
const db = await getDb();
const [row] = await db
  .select({ m: teamMembers, perms: rolePermissions.permissions })
  .from(teamMembers)
  .leftJoin(rolePermissions, eq(rolePermissions.role, teamMembers.role))
  .where(sql`lower(${teamMembers.email}) = ${as} and ${teamMembers.active}`);
if (!row) throw new Error(`No active employee with the email ${as}`);
const me = actorOf(row.m, row.perms);
if (!can(me, "leads.import")) throw new Error(`${as} may not import leads`);

const buf = await readFile(file);
const { headers, rows } = await readXlsx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const cols = guessColumns(headers);
console.log("Columns matched:", Object.entries(cols).map(([k, h]) => `${h} -> ${k}`).join(", "));
const mapped = rows
  .map((r) => Object.fromEntries(Object.entries(cols).map(([k, h]) => [k, String(r[h] ?? "").trim()]).filter(([, v]) => v)))
  .filter((r) => Object.keys(r).length);
const out = await importRows(db, me, { filename: basename(file), rows: mapped, assign: opt("assign", "auto"), source: opt("source", "import") });
console.log(`Rows ${out.total}: ${out.created} new, ${out.repeats} repeat enquiries, ${out.failed.length} skipped`);
for (const f of out.failed.slice(0, 20)) console.log(`  row ${f.row}: ${f.error}`);
process.exit(0);
