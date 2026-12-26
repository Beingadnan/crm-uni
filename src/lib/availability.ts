import { and, eq, gte, inArray, isNull, lt, or } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { availabilityLog, teamMembers } from "../db/schema.ts";

export type Availability = "available" | "break" | "meeting";
export const AVAILABILITY_LABEL: Record<Availability, string> = { available: "Available", break: "On break", meeting: "In a meeting" };

/** Sets what someone is doing. Breaks and meetings are logged with start and end. */
export async function setAvailability(db: DB, memberId: string, status: Availability, now = new Date()) {
  const [m] = await db.select().from(teamMembers).where(eq(teamMembers.id, memberId));
  if (!m) return;
  if (m.availability === status) return;
  await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    await tx.update(availabilityLog).set({ endedAt: now }).where(and(eq(availabilityLog.memberId, memberId), isNull(availabilityLog.endedAt)));
    if (status !== "available") await tx.insert(availabilityLog).values({ memberId, status, startedAt: now });
    await tx.update(teamMembers).set({ availability: status, availabilitySince: now }).where(eq(teamMembers.id, memberId));
  });
}

/** Break and meeting stretches that overlap [from, to), clipped to it, per person. */
export async function awayPeriods(db: DB, ids: string[], from: Date, to: Date) {
  const out = new Map<string, { status: Availability; start: Date; end: Date }[]>();
  if (!ids.length) return out;
  const rows = await db
    .select()
    .from(availabilityLog)
    .where(and(inArray(availabilityLog.memberId, ids), lt(availabilityLog.startedAt, to), or(isNull(availabilityLog.endedAt), gte(availabilityLog.endedAt, from))));
  for (const r of rows) {
    const start = r.startedAt < from ? from : r.startedAt;
    const end = !r.endedAt || r.endedAt > to ? to : r.endedAt;
    if (end <= start) continue;
    out.set(r.memberId, [...(out.get(r.memberId) ?? []), { status: r.status, start, end }]);
  }
  return out;
}

/** Minutes of [a, b) not covered by any of the periods. */
export function minutesOutside(a: Date, b: Date, periods: { start: Date; end: Date }[]) {
  let ms = b.getTime() - a.getTime();
  for (const p of periods) {
    const s = Math.max(a.getTime(), p.start.getTime());
    const e = Math.min(b.getTime(), p.end.getTime());
    if (e > s) ms -= e - s;
  }
  return Math.max(0, ms);
}
