import { and, eq, gt, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { activities, appointments, leads, statuses, teamMembers } from "../db/schema.ts";
import { fireEvent, runTimedAutomations } from "./automations.ts";
import { assignLead, takeAssignLock } from "./assign.ts";
import type { CrmSettings } from "./defaults.ts";
import { notify, supervisorsOf } from "./notify.ts";
import { rescoreAll } from "./score.ts";
import { runMonitoring } from "./monitor.ts";
import { remindTasks } from "./tasks.ts";
import { remindDeadlines } from "./admissions.ts";
import { shiftMinutesBetween } from "./time.ts";
import { runTransfers } from "./leadTransfer.ts";

const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });

/**
 * Runs every few minutes: flags leads whose first call is late, hands them on when the
 * setting says so, and gives waiting (unassigned) leads to anyone who can now take them.
 */
export async function runTick(db: DB, cfg: CrmSettings, now = new Date()) {
  let late = 0;
  let reassigned = 0;
  let assigned = 0;
  const newlyAssigned: string[] = [];

  await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    await takeAssignLock(tx);

    // First-call deadlines and the 3-day no-work rule (leadTransfer.ts), before anything else.
    const perCall = cfg.sla.minutesPerLead ?? 0;
    const moved = await runTransfers(tx, cfg, now);
    reassigned += moved.callTime + moved.noWork + moved.unassigned;

    const waiting = await tx
      .select({ lead: leads, owner: teamMembers })
      .from(leads)
      .innerJoin(statuses, eq(statuses.key, leads.statusKey))
      .innerJoin(teamMembers, eq(teamMembers.id, leads.ownerId))
      .where(and(eq(statuses.isClosed, false), eq(leads.attempts, 0), isNotNull(leads.assignedAt), ne(leads.source, "import")));

    for (const { lead, owner } of waiting) {
      const mins = shiftMinutesBetween(owner, lead.assignedAt!, now);
      const reassignAfter = perCall > 0 ? 0 : cfg.sla.reassignAfterMinutes;
      if (!owner.active || (reassignAfter > 0 && mins >= reassignAfter)) {
        const to = await assignLead(tx, lead, cfg, now, {
          reason: owner.active ? `not called in ${mins} min` : `${owner.name} is inactive`,
          excludeId: owner.id,
        });
        if (to) {
          reassigned++;
          continue;
        }
      }
      if (!lead.slaAlertedAt && mins >= cfg.sla.firstCallMinutes) {
        await tx.update(leads).set({ slaAlertedAt: now }).where(eq(leads.id, lead.id));
        await tx.insert(activities).values({
          leadId: lead.id,
          type: "sla_breach",
          body: `Not called within ${cfg.sla.firstCallMinutes} working minutes`,
          meta: { owner: owner.id, minutes: mins },
          createdAt: now,
        });
        await notify(tx, [owner.id], { type: "sla_breach", leadId: lead.id, title: `Call ${lead.name} now`, body: `Waiting ${mins} working minutes` }, now);
        await notify(tx, await supervisorsOf(tx, owner), {
          type: "sla_breach",
          leadId: lead.id,
          title: `${lead.name} not called yet`,
          body: `${owner.name}, ${mins} working minutes`,
        }, now);
        late++;
      }
    }

    const given = await giveWaitingLeads(tx, cfg, now);
    assigned += given.length;
    newlyAssigned.push(...given);
  });

  // Follow-ups that just came due remind their owner once (only recent ones, never a flood of old ones).
  const dueRows = await db
    .select({ id: leads.id, name: leads.name, ownerId: leads.ownerId, at: leads.nextFollowUpAt })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(
      and(
        eq(statuses.isClosed, false),
        isNotNull(leads.ownerId),
        lte(leads.nextFollowUpAt, now),
        gt(leads.nextFollowUpAt, new Date(now.getTime() - 12 * 3_600_000)),
        sql`${leads.followUpNotifiedFor} is distinct from ${leads.nextFollowUpAt}`,
      ),
    )
    .limit(500);
  for (const r of dueRows) {
    await db.update(leads).set({ followUpNotifiedFor: r.at }).where(eq(leads.id, r.id));
    await notify(db, [r.ownerId], { type: "follow_up_due", leadId: r.id, title: `Follow up with ${r.name} now` }, now);
  }

  // Appointments starting within 30 minutes remind the counsellor once.
  const soon = await db
    .select({ a: appointments, name: leads.name })
    .from(appointments)
    .innerJoin(leads, eq(leads.id, appointments.leadId))
    .where(and(eq(appointments.status, "scheduled"), isNull(appointments.remindedAt), lte(appointments.startsAt, new Date(now.getTime() + 30 * 60_000)), gt(appointments.startsAt, new Date(now.getTime() - 15 * 60_000))));
  for (const { a, name } of soon) {
    await db.update(appointments).set({ remindedAt: now }).where(eq(appointments.id, a.id));
    await notify(db, [a.ownerId], { type: "appointment", leadId: a.leadId, title: `${a.kind === "counselling" ? "Counselling" : a.kind} with ${name} at ${timeFmt.format(a.startsAt)}` }, now);
  }

  for (const id of newlyAssigned) await fireEvent(db, "lead_assigned", id, { cfg, now });
  const automated = await runTimedAutomations(db, cfg, now);
  const rescored = await rescoreAll(db, now);
  const monitored = await runMonitoring(db, cfg.monitoring, now, cfg.distribution.onlySignedIn ?? true);
  const taskReminders = await remindTasks(db, now);
  const deadlineReminders = await remindDeadlines(db, now);

  return { late, reassigned, assigned, reminders: dueRows.length + soon.length, automated, rescored, taskReminders, deadlineReminders, ...monitored };
}

/**
 * Gives leads waiting in Unassigned (last 30 days, oldest first) to whoever can take them now.
 * Call inside a transaction that holds the assign lock. Returns the ids of the leads given out.
 */
export async function giveWaitingLeads(tx: DB, cfg: CrmSettings, now: Date): Promise<string[]> {
  const unassigned = await tx
    .select({ lead: leads })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(and(isNull(leads.ownerId), eq(statuses.isClosed, false), gt(leads.createdAt, new Date(now.getTime() - 30 * 86_400_000))))
    .orderBy(leads.createdAt)
    .limit(200);
  const given: string[] = [];
  for (const { lead } of unassigned) {
    if (await assignLead(tx, lead, cfg, now, { reason: "was waiting" })) given.push(lead.id);
    else break; // nobody can take more right now
  }
  return given;
}
