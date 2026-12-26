import { sql, type SQL } from "drizzle-orm";
import type { DB } from "../../db/index.ts";
import { visibleOwners } from "../leadActions.ts";
import { can, type Actor } from "../permissions.ts";
import { istAt, startOfIstDay } from "../time.ts";

export type Funnel = {
  key: string;
  leads: number;
  enquiries: number;
  valid: number;
  contacted: number;
  qualified: number;
  applied: number;
  admitted: number;
  enrolled: number;
  junk: number;
};

/**
 * Lead counts through the funnel, grouped by any column expression, for leads received in [from, to)
 * and inside `scope` (the viewer's visibility, already a SQL condition on table "l").
 */
export async function funnelBy(db: DB, group: SQL, from: Date, to: Date, scope: SQL | undefined, extra?: SQL): Promise<Funnel[]> {
  const res = await db.execute(sql`
    select ${group} as key,
      count(*)::int as leads,
      sum(l.enquiry_count)::int as enquiries,
      count(*) filter (where not s.is_junk)::int as valid,
      count(*) filter (where s.is_contacted)::int as contacted,
      count(*) filter (where s.is_qualified)::int as qualified,
      count(*) filter (where s.is_applied)::int as applied,
      count(*) filter (where s.is_admitted)::int as admitted,
      count(*) filter (where s.is_enrolled)::int as enrolled,
      count(*) filter (where s.is_junk)::int as junk
    from leads l join statuses s on s.key = l.status_key
    where l.created_at >= ${from} and l.created_at < ${to}
      ${scope ? sql`and ${scope}` : sql``}
      ${extra ? sql`and ${extra}` : sql``}
    group by 1
    order by 2 desc
  `);
  return (res as unknown as { rows: Funnel[] }).rows.map((r) => ({ ...r, key: r.key ?? "" }));
}

export const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : "–");
export const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
export const per = (paise: number, n: number) => (n ? rupees(paise / n) : "–");


/** The viewer's visibility as a condition on alias "l". */
export async function scopeSql(db: DB, me: Actor): Promise<SQL | undefined> {
  const owners = await visibleOwners(db, me);
  if (owners === "all") return undefined;
  const list = sql.join(owners.map((o) => sql`${o}::uuid`), sql`, `);
  return can(me, "leads.assign") ? sql`(l.owner_id in (${list}) or l.owner_id is null)` : sql`l.owner_id in (${list})`;
}

export const RANGES = { today: "Today", "7": "Last 7 days", "30": "Last 30 days", "90": "Last 90 days", month: "This month" } as const;

/** Reads ?range= or ?from=&to= (India dates). Returns [from, to) and a label. */
export function readRange(sp: { range?: string; from?: string; to?: string }, now = new Date()) {
  const d = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00+05:30`) : null);
  const from = d(sp.from);
  const to = d(sp.to);
  if (from && to && to >= from) return { from, to: new Date(to.getTime() + 86_400_000), label: `${sp.from} to ${sp.to}`, key: "custom" };
  const key = (sp.range && sp.range in RANGES ? sp.range : "30") as keyof typeof RANGES;
  const end = istAt(now, 24 * 60);
  if (key === "today") return { from: startOfIstDay(now), to: end, label: RANGES[key], key };
  if (key === "month") {
    const ist = new Date(now.getTime() + 330 * 60_000);
    return { from: new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60_000), to: end, label: RANGES[key], key };
  }
  return { from: new Date(startOfIstDay(now).getTime() - (Number(key) - 1) * 86_400_000), to: end, label: RANGES[key], key };
}
