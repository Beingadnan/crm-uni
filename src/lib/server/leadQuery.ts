import { and, inArray, eq, gte, ilike, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { DB } from "../../db/index.ts";
import { startOfIstDay } from "../time.ts";
import { leads, sourceEnum, statuses } from "../../db/schema.ts";
import { leadScope } from "../leadActions.ts";
import type { Actor } from "../permissions.ts";
import { normalizePhone } from "../phone.ts";
import { HOT_AT, WARM_AT } from "../score.ts";

export type LeadFilters = Partial<
  Record<"q" | "stage" | "owner" | "source" | "view" | "from" | "to" | "page" | "priority" | "campaign" | "course" | "sort" | "tag" | "heat" | "reason" | "team", string>
>;
const KEYS = ["q", "stage", "owner", "source", "view", "from", "to", "page", "priority", "campaign", "course", "sort", "tag", "heat", "reason", "team"] as const;

export function readFilters(sp: Record<string, string | string[] | undefined>): LeadFilters {
  const out: LeadFilters = {};
  for (const k of KEYS) {
    const v = sp[k];
    const s = (Array.isArray(v) ? v[0] : v)?.slice(0, 160);
    if (s) out[k] = s;
  }
  return out;
}

const day = (v: string | undefined, add = 0) =>
  v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(new Date(`${v}T00:00:00+05:30`).getTime() + add * 86_400_000) : null;
const esc = (s: string) => s.replace(/[%_\\]/g, (c) => `\\${c}`);
const open = sql`${leads.statusKey} in (select key from ${statuses} where not is_closed)`;

/** WHERE for the lead lists and CSV export, always inside what this person may see. */
export async function leadWhere(db: DB, me: Actor, f: LeadFilters, opts: { mine?: boolean } = {}): Promise<SQL | undefined> {
  const parts: (SQL | undefined)[] = [opts.mine ? eq(leads.ownerId, me.id) : await leadScope(db, me)];
  if (f.q) {
    const q = f.q.trim();
    const p = normalizePhone(q) ?? q.replace(/\D/g, "");
    const like = `%${esc(q)}%`;
    parts.push(
      or(
        ilike(leads.name, like),
        ilike(leads.email, like),
        ilike(leads.course, like),
        ilike(leads.city, like),
        p.length >= 4 ? ilike(leads.phone, `%${p}%`) : undefined,
        /^#?\d{1,7}$/.test(q) ? eq(leads.ref, Number(q.replace("#", ""))) : undefined,
      ),
    );
  }
  if (f.stage) parts.push(eq(leads.statusKey, f.stage));
  if (f.owner === "none") parts.push(isNull(leads.ownerId));
  else if (f.owner && /^[0-9a-f-]{36}$/i.test(f.owner)) parts.push(eq(leads.ownerId, f.owner));
  if (f.source && (sourceEnum.enumValues as readonly string[]).includes(f.source))
    parts.push(eq(leads.source, f.source as (typeof sourceEnum.enumValues)[number]));
  if (f.priority && ["urgent", "high", "medium", "low"].includes(f.priority)) parts.push(eq(leads.priority, f.priority as "high"));
  if (f.campaign) parts.push(f.campaign === "none" ? isNull(leads.campaign) : eq(leads.campaign, f.campaign));
  if (f.course) parts.push(ilike(leads.course, `%${esc(f.course)}%`));
  if (f.tag) parts.push(sql`${f.tag} = any(${leads.tags})`);
  if (f.reason) parts.push(eq(leads.closeReason, f.reason));
  if (f.heat === "hot") parts.push(and(open, gte(leads.score, HOT_AT)));
  if (f.heat === "warm") parts.push(and(open, gte(leads.score, WARM_AT), lt(leads.score, HOT_AT)));
  if (f.heat === "cold") parts.push(and(open, lt(leads.score, WARM_AT)));
  const from = day(f.from);
  const to = day(f.to, 1);
  if (from) parts.push(gte(leads.createdAt, from));
  if (to) parts.push(lt(leads.createdAt, to));
  if (f.view === "open") parts.push(open);
  // Admitted and enrolled students live on the Admissions page; the lead lists leave them out
  // unless someone searches for them or picks their stage or the Admitted view.
  if ((!f.view || f.view === "open" || f.view === "all" || (opts?.mine && f.view !== "applying" && f.view !== "admitted")) && !f.q && !f.stage) parts.push(sql`${leads.statusKey} not in (select key from ${statuses} where is_admitted)`);
  if (f.view === "new") parts.push(and(open, eq(leads.attempts, 0)));
  // A counsellor's day: leads given to them today, and older leads whose follow-up is due.
  if (f.view === "today") parts.push(and(open, gte(leads.assignedAt, startOfIstDay(new Date()))));
  if (f.view === "followups")
    parts.push(and(open, lt(leads.nextFollowUpAt, new Date(Date.now() + 60_000)), or(isNull(leads.assignedAt), lt(leads.assignedAt, startOfIstDay(new Date())))));
  // Overview links: never reached yet, and interested or in counselling.
  if (f.view === "uncontacted") parts.push(and(open, isNull(leads.firstContactedAt)));
  if (f.view === "interested") parts.push(and(open, inArray(leads.statusKey, ["interested", "counselling_scheduled", "counselling_completed"])));
  if (f.view === "overdue") parts.push(and(open, lt(leads.nextFollowUpAt, new Date(Date.now() - 15 * 60_000))));
  if (f.view === "late") parts.push(and(open, sql`${leads.slaAlertedAt} is not null`, eq(leads.attempts, 0)));
  if (f.view === "hot") parts.push(and(open, gte(leads.score, HOT_AT)));
  if (f.view === "unassigned") parts.push(and(open, isNull(leads.ownerId)));
  if (f.view === "waiting") parts.push(and(open, isNull(leads.ownerId), lt(leads.createdAt, new Date(Date.now() - 3_600_000))));
  if (f.team && /^[0-9a-f-]{36}$/i.test(f.team)) parts.push(sql`${leads.ownerId} in (select id from team_members where team_id = ${f.team}::uuid)`);
  if (f.view === "due") parts.push(and(open, lt(leads.nextFollowUpAt, new Date(Date.now() + 60_000))));
  if (f.view === "applying") parts.push(sql`${leads.statusKey} in (select key from ${statuses} where is_applied and not is_admitted and not is_closed)`);
  if (f.view === "admitted") parts.push(sql`${leads.statusKey} in (select key from ${statuses} where is_admitted)`);
  if (f.view === "junk") parts.push(sql`${leads.statusKey} in (select key from ${statuses} where is_junk)`);
  if (f.view === "lost") parts.push(sql`${leads.statusKey} in (select key from ${statuses} where is_closed and not is_admitted and not is_junk)`);
  if (f.view === "repeat") parts.push(sql`${leads.enquiryCount} > 1`);
  if (f.view === "untouched") parts.push(and(open, sql`${leads.lastActivityAt} is null or ${leads.lastActivityAt} < now() - interval '3 days'`));
  return and(...parts.filter(Boolean));
}
