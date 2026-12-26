import { and, eq, inArray, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { targets } from "../db/schema.ts";

const IST_MS = 330 * 60_000;

/** "2026-12" for the month it is now in India. */
export function monthKey(now = new Date()) {
  return new Date(now.getTime() + IST_MS).toISOString().slice(0, 7);
}

export function isMonthKey(v: unknown): v is string {
  return typeof v === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(v);
}

/** Start and end (exclusive) of an India-time month, as instants. */
export function monthBounds(month: string) {
  const [y, m] = month.split("-").map(Number);
  return { from: new Date(Date.UTC(y, m - 1, 1) - IST_MS), to: new Date(Date.UTC(y, m, 1) - IST_MS) };
}

export function monthLabel(month: string) {
  const { from } = monthBounds(month);
  return new Date(from.getTime() + IST_MS).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

export type Progress = { memberId: string; admissionsTarget: number; callsTarget: number; dailyCallsTarget: number; dailyFollowUpsTarget: number; applicationsTarget: number; admissions: number; calls: number; applications: number };

/**
 * Targets and what was achieved for each person in a month. Admissions count the person's students who
 * reached an admitted stage in the month (same rule as Reports); calls count calls they logged.
 */
export async function monthProgress(db: DB, month: string, memberIds: string[]): Promise<Progress[]> {
  if (!memberIds.length) return [];
  const { from, to } = monthBounds(month);
  const set = await db.select().from(targets).where(and(eq(targets.month, month), inArray(targets.memberId, memberIds)));
  const ids = sql.join(memberIds.map((i) => sql`${i}::uuid`), sql`, `);
  const res = await db.execute(sql`
    select m.id,
      (select count(*) from leads l join statuses s on s.key = l.status_key
        where l.owner_id = m.id and s.is_admitted and l.stage_changed_at >= ${from} and l.stage_changed_at < ${to})::int as admissions,
      (select count(*) from activities a where a.actor_id = m.id and a.type = 'call' and a.created_at >= ${from} and a.created_at < ${to})::int as calls,
      (select count(*) from applications x join leads l on l.id = x.lead_id where l.owner_id = m.id and x.created_at >= ${from} and x.created_at < ${to})::int as applications
    from team_members m where m.id in (${ids})`);
  const done = new Map((res as unknown as { rows: { id: string; admissions: number; calls: number; applications: number }[] }).rows.map((r) => [r.id, r]));
  return memberIds.map((id) => {
    const t = set.find((x) => x.memberId === id);
    const d = done.get(id);
    return { memberId: id, admissionsTarget: t?.admissions ?? 0, callsTarget: t?.calls ?? 0, dailyCallsTarget: t?.dailyCalls ?? 0, dailyFollowUpsTarget: t?.dailyFollowUps ?? 0, applicationsTarget: t?.applications ?? 0, admissions: d?.admissions ?? 0, calls: d?.calls ?? 0, applications: d?.applications ?? 0 };
  });
}

/** Saves one person's targets for a month; zero for both removes them. */
export async function saveTarget(db: DB, memberId: string, month: string, admissions: number, calls: number, now = new Date(), dailyCalls = 0, dailyFollowUps = 0, applications = 0) {
  if (!admissions && !calls && !dailyCalls && !dailyFollowUps && !applications) {
    await db.delete(targets).where(and(eq(targets.memberId, memberId), eq(targets.month, month)));
    return;
  }
  await db
    .insert(targets)
    .values({ memberId, month, admissions, calls, dailyCalls, dailyFollowUps, applications, updatedAt: now })
    .onConflictDoUpdate({ target: [targets.memberId, targets.month], set: { admissions, calls, dailyCalls, dailyFollowUps, applications, updatedAt: now } });
}

/** 0–100 for a progress ring; no target shows as nothing to track. */
export const pctOf = (done: number, target: number) => (target > 0 ? Math.min(100, Math.round((done / target) * 100)) : null);
