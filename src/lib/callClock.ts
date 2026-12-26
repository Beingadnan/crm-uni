import { and, eq, gt, isNull, max, ne, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { leads, statuses } from "../db/schema.ts";
import type { CrmSettings } from "./defaults.ts";
import { addShiftMinutes, type Shift } from "./time.ts";

/**
 * First-call clock. Every lead a counsellor receives adds `minutesPerLead` working minutes to their
 * current batch; all leads in the batch share one deadline. A lead that arrives after the batch ran
 * out starts a new batch. When the deadline passes, leads still without a logged call move on
 * (see moveUncalled in leadTransfer.ts).
 *
 * Call inside the transaction that sets the owner, after the owner is set.
 */
export async function startCallClock(tx: DB, leadId: string, member: Shift & { id: string }, cfg: CrmSettings, now: Date) {
  const per = cfg.sla.minutesPerLead ?? 0;
  if (per <= 0) {
    await tx.update(leads).set({ callDeadlineAt: null, firstCallAt: null }).where(eq(leads.id, leadId));
    return null;
  }
  // The member's running batch: their open leads still waiting for a first call, deadline still ahead.
  const batch = and(
    eq(leads.ownerId, member.id),
    isNull(leads.firstCallAt),
    gt(leads.callDeadlineAt, now),
    ne(leads.id, leadId),
    sql`${leads.statusKey} in (select key from ${statuses} where not is_closed)`,
  );
  const [{ latest }] = await tx.select({ latest: max(leads.callDeadlineAt) }).from(leads).where(batch);
  const deadline = addShiftMinutes(member, latest ?? now, per);
  await tx.update(leads).set({ callDeadlineAt: deadline, firstCallAt: null }).where(eq(leads.id, leadId));
  if (latest) await tx.update(leads).set({ callDeadlineAt: deadline }).where(batch);
  return deadline;
}

/** Real work on a lead resets the 3-day clock. */
export async function markWork(tx: DB, leadId: string, now: Date) {
  await tx.update(leads).set({ lastWorkAt: now }).where(eq(leads.id, leadId));
}

/** This counsellor's current batch, for their dashboard. */
export async function currentBatch(db: DB, memberId: string, now: Date) {
  const rows = await db
    .select({ id: leads.id, name: leads.name, deadline: leads.callDeadlineAt })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(and(eq(leads.ownerId, memberId), isNull(leads.firstCallAt), eq(statuses.isClosed, false), gt(leads.callDeadlineAt, new Date(now.getTime() - 60_000))));
  if (!rows.length) return null;
  const deadline = new Date(Math.max(...rows.map((r) => r.deadline!.getTime())));
  return { left: rows.length, deadline };
}
