import { eq, inArray, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { leads, statuses, type Lead, type Status } from "../db/schema.ts";

export type Heat = "hot" | "warm" | "cold";
export const HEAT_LABEL: Record<Heat, string> = { hot: "Hot", warm: "Warm", cold: "Cold" };
export const HOT_AT = 50;
export const WARM_AT = 25;

/** Brand-new, never-called leads show no heat: they are urgent for a different reason. */
export const showsHeat = (l: Pick<Lead, "attempts" | "firstContactedAt">, s: Pick<Status, "isClosed"> | undefined) => !!s && !s.isClosed && (l.attempts > 0 || !!l.firstContactedAt);

export const heatOf = (score: number): Heat => (score >= HOT_AT ? "hot" : score >= WARM_AT ? "warm" : "cold");

type Scorable = Pick<Lead, "attempts" | "enquiryCount" | "priority" | "lastActivityAt" | "nextFollowUpAt" | "firstContactedAt" | "email" | "course">;
type StageFlags = Pick<Status, "isContacted" | "isQualified" | "isApplied" | "isAdmitted" | "isClosed" | "isJunk">;

const DAY = 86_400_000;

/**
 * A 0–100 score of how likely and how soon this student is to take admission, with the reasons,
 * so counsellors can see why a lead is Hot. Closed leads score 0.
 */
export function scoreLead(l: Scorable, s: StageFlags | undefined, now = new Date()): { score: number; why: string[] } {
  if (!s || s.isClosed || s.isJunk) return { score: 0, why: [] };
  const why: string[] = [];
  let n = 0;
  const add = (pts: number, reason: string) => {
    n += pts;
    why.push(`${pts > 0 ? "+" : ""}${pts} ${reason}`);
  };
  if (s.isAdmitted) add(60, "admitted");
  else if (s.isApplied) add(45, "applied");
  else if (s.isQualified) add(30, "interested");
  else if (s.isContacted) add(12, "spoken to");

  const quiet = l.lastActivityAt ? (now.getTime() - l.lastActivityAt.getTime()) / DAY : Infinity;
  if (l.firstContactedAt && quiet <= 3) add(15, "active in the last 3 days");
  else if (l.firstContactedAt && quiet <= 7) add(8, "active this week");
  else if (quiet > 21) add(-10, "quiet for 3+ weeks");

  if (l.enquiryCount > 1) add(Math.min(15, 5 * l.enquiryCount), `enquired ${l.enquiryCount} times`);
  if (l.priority === "urgent") add(15, "urgent");
  else if (l.priority === "high") add(10, "high priority");
  else if (l.priority === "low") add(-5, "low priority");
  if (l.course) add(5, "course chosen");
  if (l.email) add(3, "email given");
  if (!l.firstContactedAt && l.attempts > 2) add(-5 * Math.min(4, l.attempts - 2), `${l.attempts} calls unanswered`);
  if (l.nextFollowUpAt && now.getTime() - l.nextFollowUpAt.getTime() > 3 * DAY) add(-10, "follow-up overdue 3+ days");

  return { score: Math.max(0, Math.min(100, Math.round(n))), why };
}

const pick = {
  id: leads.id,
  score: leads.score,
  attempts: leads.attempts,
  enquiryCount: leads.enquiryCount,
  priority: leads.priority,
  lastActivityAt: leads.lastActivityAt,
  nextFollowUpAt: leads.nextFollowUpAt,
  firstContactedAt: leads.firstContactedAt,
  email: leads.email,
  course: leads.course,
  isContacted: statuses.isContacted,
  isQualified: statuses.isQualified,
  isApplied: statuses.isApplied,
  isAdmitted: statuses.isAdmitted,
  isClosed: statuses.isClosed,
  isJunk: statuses.isJunk,
};

/** Saves fresh scores; leads whose score did not change are not written. */
async function save(db: DB, rows: (Scorable & StageFlags & { id: string; score: number })[], now: Date) {
  const byScore = new Map<number, string[]>();
  for (const r of rows) {
    const { score } = scoreLead(r, r, now);
    if (score !== r.score) byScore.set(score, [...(byScore.get(score) ?? []), r.id]);
  }
  let changed = 0;
  for (const [score, ids] of byScore) {
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      await db.update(leads).set({ score }).where(inArray(leads.id, part));
      changed += part.length;
    }
  }
  return changed;
}

export async function rescoreLead(db: DB, leadId: string, now = new Date()) {
  const rows = await db.select(pick).from(leads).innerJoin(statuses, eq(statuses.key, leads.statusKey)).where(eq(leads.id, leadId));
  return save(db, rows, now);
}

/** Every open lead, plus closed ones still holding a score. Run from the tick. */
export async function rescoreAll(db: DB, now = new Date()) {
  const rows = await db
    .select(pick)
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(sql`(${statuses.isClosed} = false or ${leads.score} > 0)`);
  return save(db, rows, now);
}
