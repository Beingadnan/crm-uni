import { and, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { activities, leads, statuses, teamMembers, type Lead } from "../db/schema.ts";
import { assignLead } from "./assign.ts";
import type { CrmSettings } from "./defaults.ts";
import { notify } from "./notify.ts";

export type TransferType = "call_time" | "no_work";

const fmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * Moves a lead its counsellor did not work on to the next eligible person, or to Unassigned when
 * nobody else can take it (the tick retries Unassigned leads). Locks the lead row and checks the
 * reason again first, so a call logged at the same moment wins and a lead never moves twice.
 * Run inside the tick's transaction, which holds the assign lock.
 */
export async function autoTransfer(tx: DB, leadId: string, type: TransferType, cfg: CrmSettings, now: Date): Promise<"moved" | "unassigned" | "stayed" | "skipped"> {
  // Lock the row: a call being saved right now waits, or wins if it got there first.
  await tx.execute(sql`select 1 from leads where id = ${leadId} for update`);
  const [row] = await tx.select().from(leads).where(eq(leads.id, leadId));
  if (!row || !row.ownerId) return "skipped";
  if (!(await stillDue(tx, row, type, cfg, now))) return "skipped";
  const [owner] = await tx.select().from(teamMembers).where(eq(teamMembers.id, row.ownerId));
  const [last] = (
    (await tx.execute(
      sql`select outcome, body, created_at from activities where lead_id = ${row.id} and type = 'call' order by created_at desc limit 1`,
    )) as unknown as { rows: { outcome: string | null; body: string | null; created_at: string }[] }
  ).rows;
  const reason =
    type === "call_time"
      ? `not called by ${row.callDeadlineAt ? fmt.format(row.callDeadlineAt) : "the deadline"}`
      : `no work for ${cfg.sla.staleDays} days`;
  const meta = {
    why: type,
    prevAssignedAt: row.assignedAt?.toISOString() ?? null,
    lastRemark: last?.body ?? null,
    lastCall: last ? { outcome: last.outcome, at: new Date(last.created_at).toISOString() } : null,
  };
  const to = await assignLead(tx, row, cfg, now, { reason, excludeId: row.ownerId, why: type, meta });
  await tx.update(leads).set({ autoTransferredAt: now }).where(eq(leads.id, row.id));
  if (to) {
    if (owner) await notify(tx, [owner.id], { type: "reassigned", leadId: row.id, title: `${row.name} moved to ${to.name}`, body: reason }, now);
    return "moved";
  }
  if (owner?.active) {
    // Nobody else can take it: it stays with the same person, who keeps getting the late-call alerts.
    // The first-call clock stops and the 3-day clock restarts from now, so it is not tried every tick.
    await tx.update(leads).set({ callDeadlineAt: null, updatedAt: now }).where(eq(leads.id, row.id));
    await tx.insert(activities).values({
      leadId: row.id,
      type: "sla_breach",
      body: `${reason}; nobody else is free, so it stays with ${owner.name}`,
      meta: { ...meta, kind: "no_one_free", owner: owner.id },
      createdAt: now,
    });
    return "stayed";
  }
  // Its owner is no longer active and nobody else is free: Unassigned, given out when someone can take it.
  await tx.update(leads).set({ ownerId: null, callDeadlineAt: null, firstCallAt: null, updatedAt: now }).where(eq(leads.id, row.id));
  await tx.insert(activities).values({
    leadId: row.id,
    type: "reassigned",
    body: `Moved to Unassigned (${reason}; nobody else free)`,
    meta: { ...meta, from: row.ownerId, to: null },
    createdAt: now,
  });
  return "unassigned";
}

/** The reason still holds for this exact row (re-read under the row lock). */
async function stillDue(tx: DB, row: Lead, type: TransferType, cfg: CrmSettings, now: Date) {
  const [st] = await tx.select().from(statuses).where(eq(statuses.key, row.statusKey));
  if (!st || st.isClosed || st.isAdmitted) return false;
  if (type === "call_time") return !row.firstCallAt && !!row.callDeadlineAt && row.callDeadlineAt <= now && (cfg.sla.minutesPerLead ?? 0) > 0;
  const days = cfg.sla.staleDays ?? 0;
  if (days <= 0 || !row.firstCallAt || st.kind !== "pipeline" || st.isQualified || st.isApplied) return false;
  // From the assignment, the last real work, or the last time it was tried and nobody else was free.
  const since = Math.max(row.assignedAt?.getTime() ?? 0, row.lastWorkAt?.getTime() ?? 0, row.autoTransferredAt?.getTime() ?? 0);
  return now.getTime() - since >= days * 86_400_000;
}

/** Finds leads whose first-call time or 3-day allowance has run out and moves them on. */
export async function runTransfers(tx: DB, cfg: CrmSettings, now: Date) {
  const out = { callTime: 0, noWork: 0, unassigned: 0, stayed: 0 };
  if ((cfg.sla.minutesPerLead ?? 0) > 0) {
    const due = await tx
      .select({ id: leads.id })
      .from(leads)
      .innerJoin(statuses, eq(statuses.key, leads.statusKey))
      .where(and(isNotNull(leads.ownerId), isNull(leads.firstCallAt), lte(leads.callDeadlineAt, now), eq(statuses.isClosed, false), eq(statuses.isAdmitted, false)))
      .orderBy(leads.callDeadlineAt)
      .limit(300);
    for (const { id } of due) {
      const r = await autoTransfer(tx, id, "call_time", cfg, now);
      if (r === "moved") out.callTime++;
      if (r === "unassigned") out.unassigned++;
      if (r === "stayed") out.stayed++;
    }
  }
  const days = cfg.sla.staleDays ?? 0;
  if (days > 0) {
    const cut = new Date(now.getTime() - days * 86_400_000);
    const stale = await tx
      .select({ id: leads.id })
      .from(leads)
      .innerJoin(statuses, eq(statuses.key, leads.statusKey))
      .where(
        and(
          isNotNull(leads.ownerId),
          isNotNull(leads.firstCallAt),
          eq(statuses.kind, "pipeline"),
          eq(statuses.isClosed, false),
          eq(statuses.isQualified, false),
          eq(statuses.isApplied, false),
          lte(leads.assignedAt, cut),
          sql`greatest(${leads.assignedAt}, coalesce(${leads.lastWorkAt}, ${leads.assignedAt}), coalesce(${leads.autoTransferredAt}, ${leads.assignedAt})) <= ${cut}`,
        ),
      )
      .limit(300);
    for (const { id } of stale) {
      const r = await autoTransfer(tx, id, "no_work", cfg, now);
      if (r === "moved") out.noWork++;
      if (r === "unassigned") out.unassigned++;
      if (r === "stayed") out.stayed++;
    }
  }
  return out;
}

