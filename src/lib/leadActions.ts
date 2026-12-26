import { and, desc, eq, gte, inArray, isNull, or, sql, type SQL, ne } from "drizzle-orm";
import { MIN_NOTE, NOTE_REQUIRED } from "./callReplies.ts";
import type { DB } from "../db/index.ts";
import {
  activities,
  leads,
  statuses,
  teamMembers,
  teams,
  type CallOutcome,
  type Lead,
  type Status,
  type TeamMember,
} from "../db/schema.ts";
import { assignLead, takeAssignLock } from "./assign.ts";
import type { CadenceStep, CrmSettings } from "./defaults.ts";
import { fireEvent, missingFields } from "./automations.ts";
import { notify, supervisorsOf } from "./notify.ts";
import { rescoreLead } from "./score.ts";
import { getSettings } from "./settings.ts";
import { bookCommission } from "./partners.ts";
import { can, type Actor } from "./permissions.ts";
import { nextMorning, nextShiftStart, type Shift } from "./time.ts";
import { INTEREST_LEVELS, NEXT_ACTIONS } from "./format.ts";
import { tellPartner } from "./partnerMilestones.ts";
import { startCallClock } from "./callClock.ts";

export class ActionError extends Error {}

/** IDs of the people whose leads this actor may see, or "all". */
export async function visibleOwners(db: DB, a: Actor): Promise<"all" | string[]> {
  if (a.role === "partner") return [];
  if (can(a, "leads.view_all")) return "all";
  const ids = new Set<string>([a.id]);
  if (can(a, "leads.view_team")) {
    const led = await db.select({ id: teams.id }).from(teams).where(eq(teams.leaderId, a.id));
    if (led.length) {
      const m = await db.select({ id: teamMembers.id }).from(teamMembers).where(inArray(teamMembers.teamId, led.map((t) => t.id)));
      m.forEach((x) => ids.add(x.id));
    }
  }
  if (can(a, "leads.view_branch")) {
    let branch = a.branch;
    if (!branch && a.teamId) branch = (await db.select().from(teams).where(eq(teams.id, a.teamId)))[0]?.branch ?? null;
    if (branch) {
      const m = await db
        .select({ id: teamMembers.id })
        .from(teamMembers)
        .leftJoin(teams, eq(teams.id, teamMembers.teamId))
        .where(or(eq(teamMembers.branch, branch), eq(teams.branch, branch)));
      m.forEach((x) => ids.add(x.id));
    }
  }
  return [...ids];
}

/** The WHERE that limits leads to what this actor may see. Unassigned leads are visible to whoever may assign. */
export async function leadScope(db: DB, a: Actor): Promise<SQL | undefined> {
  if (a.role === "partner") return a.partnerId ? eq(leads.partnerId, a.partnerId) : sql`false`;
  const owners = await visibleOwners(db, a);
  if (owners === "all") return undefined;
  return can(a, "leads.assign") ? or(inArray(leads.ownerId, owners), isNull(leads.ownerId)) : inArray(leads.ownerId, owners);
}

export async function getLeadFor(db: DB, a: Actor, leadId: string): Promise<Lead> {
  const scope = await leadScope(db, a);
  const [lead] = await db
    .select()
    .from(leads)
    .where(scope ? and(eq(leads.id, leadId), scope) : eq(leads.id, leadId))
    .limit(1);
  if (!lead) throw new ActionError("Lead not found");
  return lead;
}

async function editable(db: DB, a: Actor, leadId: string) {
  if (!can(a, "leads.edit")) throw new ActionError("Your role can view leads but not change them");
  return getLeadFor(db, a, leadId);
}

async function stage(db: DB, key: string): Promise<Status> {
  const [s] = await db.select().from(statuses).where(eq(statuses.key, key));
  if (!s) throw new ActionError("Unknown stage");
  return s;
}

function cadenceTime(step: CadenceStep, shift: Shift, now: Date): Date {
  if ("minutes" in step) return nextShiftStart(shift, new Date(now.getTime() + step.minutes * 60_000));
  return nextMorning(shift, now, step.plusDays ?? 0);
}

export type CallInput = {
  leadId: string;
  outcome: CallOutcome;
  /** Required when the outcome is "spoke". */
  statusKey?: string | null;
  followUpAt?: Date | null;
  priority?: "urgent" | "high" | "medium" | "low" | null;
  note?: string | null;
  durationSec?: number | null;
  /** Why the lead is closing, when the stage asks for one. */
  closeReason?: string | null;
  /** How keen the student sounded, and what happens next (from the call panel). */
  interest?: string | null;
  nextAction?: string | null;
};


/** The reason saved with a closed lead; open and admitted stages clear it. */
export function closeReasonFor(to: Status, reason: string | null | undefined, cfg: Pick<CrmSettings, "closeReasons">): string | null {
  if (!to.isClosed || to.isAdmitted) return null;
  const r = reason?.trim() || null;
  if (r && !cfg.closeReasons.includes(r)) throw new ActionError("Pick a reason from the list");
  if (!r && to.needsReason) throw new ActionError(`Pick why this lead is ${to.label.toLowerCase()}`);
  return r;
}

/** Said when the cadence closes a lead after the last unanswered call. */
export const NO_RESPONSE_REASON = "No response after many tries";

/**
 * Logs a call. Unanswered calls schedule the next try by the cadence and close the lead after the
 * last try; a conversation needs a stage, and stages that need a follow-up need a date.
 */
/** A double tap on Save must not log the same call twice (real clock, same outcome and note). */
export async function assertNotDoubleSave(db: DB, a: Actor, leadId: string, outcome: string, note: string | null | undefined) {
  const [dup] = await db
    .select({ id: activities.id, body: activities.body })
    .from(activities)
    .where(and(eq(activities.leadId, leadId), eq(activities.actorId, a.id), eq(activities.type, "call"), sql`${activities.outcome} = ${outcome}`, gte(activities.createdAt, new Date(Date.now() - 10_000))))
    .limit(1);
  if (dup && (dup.body ?? "").includes((note ?? "").trim())) throw new ActionError("This call was already saved");
}

export async function logCall(db: DB, a: Actor, input: CallInput, cfg: CrmSettings, now = new Date()) {
  // A talk or a junk mark is only useful later with what was said; no-answer calls need no note.
  if (NOTE_REQUIRED.has(input.outcome) && (input.note ?? "").trim().length < MIN_NOTE) throw new ActionError("Write a short note about the call before saving");
  const lead = await editable(db, a, input.leadId);
  const owner = lead.ownerId ? ((await db.select().from(teamMembers).where(eq(teamMembers.id, lead.ownerId)))[0] ?? a) : a;
  const attempts = lead.attempts + 1;
  const from = await stage(db, lead.statusKey);
  let to = from;
  let nextAt: Date | null = lead.nextFollowUpAt;
  let summary = "";
  let reason: string | null = null;

  switch (input.outcome) {
    case "not_answered":
    case "busy":
    case "switched_off": {
      const step = cfg.cadence.afterFailedCall[attempts - 1];
      if (from.isContacted) {
        nextAt = cadenceTime(cfg.cadence.afterFailedCall[0] ?? { minutes: 60 }, owner, now);
        summary = "Tried again, no answer";
      } else if (step) {
        to = await stage(db, "contact_attempted");
        nextAt = cadenceTime(step, owner, now);
        summary = `Try ${attempts} of ${cfg.cadence.afterFailedCall.length + 1}`;
      } else {
        to = await stage(db, cfg.cadence.closeStatus);
        nextAt = null;
        summary = `Closed after ${attempts} tries`;
        reason = cfg.closeReasons.includes(NO_RESPONSE_REASON) ? NO_RESPONSE_REASON : null;
      }
      break;
    }
    case "wrong_number":
      to = await stage(db, "invalid");
      nextAt = null;
      break;
    case "junk":
      // Put aside in the Junk tab; anyone can call it again later and give it a real stage.
      to = await stage(db, "junk");
      nextAt = null;
      break;
    case "spoke": {
      to = await stage(db, input.statusKey || (from.isContacted ? from.key : "contacted"));
      if (to.isClosed) nextAt = null;
      else if (input.followUpAt) nextAt = input.followUpAt;
      else if (to.needsFollowUp) throw new ActionError("Pick when to follow up next");
      else nextAt = nextMorning(owner, now);
      reason = closeReasonFor(to, input.closeReason, cfg);
      break;
    }
  }
  if (input.followUpAt && input.outcome !== "spoke" && !to.isClosed) nextAt = input.followUpAt;
  // Stage rules apply when the counsellor picks the stage, not to the automatic no-answer steps.
  if (input.outcome === "spoke" && to.key !== from.key) checkStageRules(lead, from, to);

  await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    // The same result and remark as the last call is not new work (keeps the 3-day clock running).
    const [prev] = await tx
      .select({ outcome: activities.outcome, body: activities.body })
      .from(activities)
      .where(and(eq(activities.leadId, lead.id), eq(activities.type, "call")))
      .orderBy(desc(activities.createdAt))
      .limit(1);
    const note = input.note?.trim().slice(0, 2000) || null;
    const newWork = !prev || prev.outcome !== input.outcome || (prev.body ?? null) !== note || to.key !== from.key;
    const done = await tx
      .update(leads)
      .set({
        // A logged call stops the first-call clock for the current owner.
        firstCallAt: lead.firstCallAt ?? now,
        ...(newWork ? { lastWorkAt: now } : {}),
        attempts,
        statusKey: to.key,
        nextFollowUpAt: nextAt,
        lastActivityAt: now,
        updatedAt: now,
        ...(to.key !== from.key ? { stageChangedAt: now } : {}),
        ...(input.outcome === "spoke" && !lead.firstContactedAt ? { firstContactedAt: now } : {}),
        ...(input.priority ? { priority: input.priority } : {}),
        ...(to.key !== from.key ? { closeReason: reason } : {}),
        pushCount: 0,
      })
      // Only if the student is still with the same person: a lead that just moved on can't be logged by its old owner.
      .where(and(eq(leads.id, lead.id), lead.ownerId ? eq(leads.ownerId, lead.ownerId) : isNull(leads.ownerId)))
      .returning({ id: leads.id });
    if (!done.length) throw new ActionError("This student was just moved to someone else. Refresh the page.");
    await tx.insert(activities).values({
      leadId: lead.id,
      actorId: a.id,
      type: "call",
      outcome: input.outcome,
      body: input.note?.trim().slice(0, 2000) || null,
      meta: {
        attempt: attempts,
        from: from.key,
        to: to.key,
        toLabel: to.label,
        next: nextAt?.toISOString() ?? null,
        ...(input.interest && (INTEREST_LEVELS as readonly string[]).includes(input.interest) ? { interest: input.interest } : {}),
        ...(input.nextAction && (NEXT_ACTIONS as readonly string[]).includes(input.nextAction) ? { nextAction: input.nextAction } : {}),
        summary,
        ...(reason && to.key !== from.key ? { reason } : {}),
        ...(input.durationSec ? { durationSec: input.durationSec } : {}),
      },
      createdAt: now,
    });
    await stageAlerts(tx, lead, owner, from, to, now);
  });
  if (to.key !== from.key) {
    await tellPartner(db, lead, from, to, now);
    await fireEvent(db, "stage_changed", lead.id, { cfg, now, stageKey: to.key });
  }
  await rescoreLead(db, lead.id, now);
  return { statusKey: to.key, nextFollowUpAt: nextAt, attempts };
}

/** Milestones the managers want to hear about; admission of a partner's student also books their commission. */
async function stageAlerts(tx: DB, lead: Lead, owner: TeamMember, from: Status, to: Status, now: Date) {
  if (from.key === to.key) return;
  if (to.isAdmitted && !from.isAdmitted && lead.partnerId) await bookCommission(tx, lead, now);
  const milestone = (to.isApplied && !from.isApplied) || (to.isAdmitted && !from.isAdmitted);
  if (!milestone) return;
  await notify(tx, await supervisorsOf(tx, owner), {
    type: "stage_alert",
    leadId: lead.id,
    title: `${lead.name}: ${to.label}`,
    body: `With ${owner.name}`,
  }, now);
}

export async function changeStage(
  db: DB,
  a: Actor,
  leadId: string,
  statusKey: string,
  followUpAt: Date | null,
  now = new Date(),
  opts: { reason?: string | null; cfg?: CrmSettings } = {},
) {
  const lead = await editable(db, a, leadId);
  const to = await stage(db, statusKey);
  const from = await stage(db, lead.statusKey);
  if (to.key === from.key) return;
  checkStageRules(lead, from, to);
  const reason = closeReasonFor(to, opts.reason, opts.cfg ?? (await getSettings(db)));
  if (to.needsFollowUp && !followUpAt && !lead.nextFollowUpAt) throw new ActionError("Pick when to follow up next");
  const nextAt = to.isClosed ? null : (followUpAt ?? lead.nextFollowUpAt);
  const owner = lead.ownerId ? (await db.select().from(teamMembers).where(eq(teamMembers.id, lead.ownerId)))[0] : undefined;
  await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    await tx
      .update(leads)
      .set({
        statusKey: to.key,
        nextFollowUpAt: nextAt,
        lastActivityAt: now,
        updatedAt: now,
        stageChangedAt: now,
        closeReason: reason,
        // A stage change is real work (3-day clock), but not a call (first-call clock keeps running).
        lastWorkAt: now,
        ...(to.isContacted && !lead.firstContactedAt ? { firstContactedAt: now } : {}),
      })
      .where(eq(leads.id, lead.id));
    await tx.insert(activities).values({
      leadId: lead.id,
      actorId: a.id,
      type: "status_change",
      body: `${from.label} to ${to.label}${reason ? `: ${reason}` : ""}`,
      meta: { from: from.key, to: to.key, next: nextAt?.toISOString() ?? null, ...(reason ? { reason } : {}) },
      createdAt: now,
    });
    if (owner) await stageAlerts(tx, lead, owner, from, to, now);
  });
  await tellPartner(db, lead, from, to, now);
  await fireEvent(db, "stage_changed", lead.id, { now, stageKey: to.key });
  await rescoreLead(db, lead.id, now);
}

/** Admin-set stage rules: fields that must be filled, and which stages a lead may come from. */
export function checkStageRules(lead: Lead, from: Status, to: Status) {
  if (to.allowedFrom.length && !to.allowedFrom.includes(from.key)) {
    throw new ActionError(`A lead can't move from ${from.label} to ${to.label}`);
  }
  const missing = missingFields(lead, to.requiredFields);
  if (missing.length) throw new ActionError(`Fill ${missing.join(", ")} before moving to ${to.label}`);
}

/** Bulk stage change from the leads table. Stages that need a follow-up keep the existing date or get tomorrow. */
export async function bulkStage(db: DB, a: Actor, leadIds: string[], statusKey: string, now = new Date(), reason?: string | null) {
  let n = 0;
  const cfg = await getSettings(db);
  for (const id of leadIds) {
    try {
      const lead = await getLeadFor(db, a, id);
      const fallback = lead.nextFollowUpAt ?? new Date(now.getTime() + 86_400_000);
      await changeStage(db, a, id, statusKey, fallback, now, { reason, cfg });
      n++;
    } catch (e) {
      if (!(e instanceof ActionError)) throw e;
    }
  }
  return n;
}


/**
 * Sets the next follow-up. Moving one that already exists is a reschedule: it needs a reason when
 * `needReason` is set and is counted, so students pushed again and again without a call show up.
 */
export async function setFollowUp(
  db: DB,
  a: Actor,
  leadId: string,
  at: Date,
  note: string | null,
  now = new Date(),
  opts: { reason?: string | null; needReason?: boolean } = {},
) {
  const lead = await editable(db, a, leadId);
  if (at.getTime() < now.getTime() - 5 * 60_000) throw new ActionError("Pick a time that is not in the past");
  const moving = !!lead.nextFollowUpAt;
  const reason = opts.reason?.trim().slice(0, 100) || null;
  if (moving && opts.needReason && !reason) throw new ActionError("Say why you're moving this follow-up");
  await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    await tx
      .update(leads)
      .set({ nextFollowUpAt: at, updatedAt: now, ...(moving ? { pushCount: sql`${leads.pushCount} + 1` } : {}) })
      .where(eq(leads.id, lead.id));
    await tx.insert(activities).values({
      leadId: lead.id,
      actorId: a.id,
      type: "follow_up_set",
      body: [reason && moving ? `Moved: ${reason}` : null, note?.trim().slice(0, 500) || null].filter(Boolean).join(". ") || null,
      meta: { at: at.toISOString(), was: lead.nextFollowUpAt?.toISOString() ?? null, ...(moving ? { rescheduled: true, reason } : {}) },
      createdAt: now,
    });
  });
}

export async function addNote(db: DB, a: Actor, leadId: string, body: string, now = new Date()) {
  const lead = await editable(db, a, leadId);
  const text = body.trim().slice(0, 2000);
  if (!text) throw new ActionError("Write a note first");
  await db.insert(activities).values({ leadId: lead.id, actorId: a.id, type: "note", body: text, createdAt: now });
  await db.update(leads).set({ lastActivityAt: now, updatedAt: now }).where(eq(leads.id, lead.id));
}

export async function logWhatsApp(db: DB, a: Actor, leadId: string, text: string | null, now = new Date()) {
  const lead = await editable(db, a, leadId);
  await db.insert(activities).values({
    leadId: lead.id,
    actorId: a.id,
    type: "whatsapp",
    body: text?.slice(0, 1000) || "Opened WhatsApp",
    createdAt: now,
  });
  await db.update(leads).set({ lastActivityAt: now, updatedAt: now }).where(eq(leads.id, lead.id));
}

/** Hands leads to a named person, or (toId = "auto") to the next in turn. */
export async function reassign(db: DB, a: Actor, leadIds: string[], toId: string | "auto", cfg: CrmSettings, now = new Date(), why: string | null = null) {
  if (!can(a, "leads.assign")) throw new ActionError("Your role can't give leads to people");
  if (leadIds.length === 0) return 0;
  const scope = await leadScope(db, a);
  const owners = await visibleOwners(db, a);
  const list = await db.select().from(leads).where(scope ? and(inArray(leads.id, leadIds), scope) : inArray(leads.id, leadIds));
  let target: TeamMember | undefined;
  if (toId !== "auto") {
    [target] = await db.select().from(teamMembers).where(and(eq(teamMembers.id, toId), eq(teamMembers.active, true), ne(teamMembers.role, "partner")));
    if (!target) throw new ActionError("That person is not active");
    if (owners !== "all" && !owners.includes(target.id)) throw new ActionError("You can only give leads to people you look after");
  }
  let moved = 0;
  await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    await takeAssignLock(tx);
    for (const lead of list) {
      if (toId === "auto") {
        if (await assignLead(tx, lead, cfg, now, { actorId: a.id, reason: `by ${a.name}${why ? `: ${why}` : ""}`, excludeId: lead.ownerId })) moved++;
      } else if (target && lead.ownerId !== target.id) {
        await tx
          .update(leads)
          .set({
            ownerId: target.id,
            assignedAt: now,
            slaAlertedAt: null,
            updatedAt: now,
            ...(lead.statusKey === "new_enquiry" ? { statusKey: "assigned", stageChangedAt: now } : {}),
          })
          .where(eq(leads.id, lead.id));
        // A lead given by hand gets a fresh first-call clock for its new owner.
        await startCallClock(tx, lead.id, target, cfg, now);
        // Keep the team move in the history too, not just the person.
        const [prev] = lead.ownerId ? await tx.select({ name: teamMembers.name, teamId: teamMembers.teamId }).from(teamMembers).where(eq(teamMembers.id, lead.ownerId)) : [];
        const teamIds = [prev?.teamId, target.teamId].filter((x): x is string => !!x);
        const tn = teamIds.length ? new Map((await tx.select({ id: teams.id, name: teams.name }).from(teams).where(inArray(teams.id, teamIds))).map((t) => [t.id, t.name])) : new Map<string, string>();
        const fromTeam = prev?.teamId ? (tn.get(prev.teamId) ?? null) : null;
        const toTeam = target.teamId ? (tn.get(target.teamId) ?? null) : null;
        await tx.insert(activities).values({
          leadId: lead.id,
          actorId: a.id,
          type: lead.ownerId ? "reassigned" : "assigned",
          body: `Given to ${target.name}${prev ? ` (was ${prev.name})` : ""}${fromTeam !== toTeam && toTeam ? `, team ${fromTeam ?? "none"} to ${toTeam}` : ""} by ${a.name}${why ? `. Reason: ${why}` : ""}`,
          meta: { from: lead.ownerId, to: target.id, fromTeam, toTeam, ...(why ? { reason: why } : {}) },
          createdAt: now,
        });
        await notify(tx, [target.id], { type: lead.ownerId ? "reassigned" : "assigned", leadId: lead.id, title: `New lead: ${lead.name}`, body: `Given to you by ${a.name}` }, now);
        moved++;
      }
    }
  });
  for (const lead of list) await fireEvent(db, "lead_assigned", lead.id, { cfg, now });
  return moved;
}

export async function deleteLeads(db: DB, a: Actor, leadIds: string[]) {
  if (!can(a, "leads.delete")) throw new ActionError("Your role can't delete leads");
  const scope = await leadScope(db, a);
  const gone = await db
    .delete(leads)
    .where(scope ? and(inArray(leads.id, leadIds), scope) : inArray(leads.id, leadIds))
    .returning({ id: leads.id, ref: leads.ref, name: leads.name });
  return gone;
}

/** Counts per stage for the pipeline header. */
export function stageCounts(db: DB, scope: SQL | undefined) {
  return db
    .select({ key: leads.statusKey, n: sql<number>`count(*)::int` })
    .from(leads)
    .where(scope)
    .groupBy(leads.statusKey);
}

/**
 * The counsellor's next student to call after this one: never-called new leads first (oldest
 * first), then follow-ups that are due, most overdue first. Null when nothing is waiting.
 */
export async function nextLeadFor(db: DB, ownerId: string, excludeId: string, now = new Date()) {
  const [row] = await db
    .select({ id: leads.id, name: leads.name })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(
      and(
        eq(leads.ownerId, ownerId),
        ne(leads.id, excludeId),
        eq(statuses.isClosed, false),
        sql`((${leads.attempts} = 0 and ${leads.firstContactedAt} is null) or ${leads.nextFollowUpAt} <= ${now})`,
      ),
    )
    .orderBy(
      sql`case when ${leads.attempts} = 0 and ${leads.firstContactedAt} is null then 0 else 1 end`,
      sql`case when ${leads.attempts} = 0 and ${leads.firstContactedAt} is null then ${leads.assignedAt} else ${leads.nextFollowUpAt} end asc nulls last`,
    )
    .limit(1);
  return row ?? null;
}

/** Who in a team would get how many of these leads: least-loaded first, only active people who take leads. */
export async function planTeamAssign(db: DB, a: Actor, leadIds: string[], teamId: string) {
  if (!can(a, "leads.assign")) throw new ActionError("Your role can't assign leads");
  const owners = await visibleOwners(db, a);
  const people = (
    await db
      .select({ id: teamMembers.id, name: teamMembers.name })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.active, true), eq(teamMembers.receivesLeads, true), isNull(teamMembers.deletedAt)))
  ).filter((p) => owners === "all" || owners.includes(p.id));
  const excluded = (
    await db
      .select({ name: teamMembers.name })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), isNull(teamMembers.deletedAt), or(eq(teamMembers.active, false), eq(teamMembers.receivesLeads, false))))
  ).map((p) => p.name);
  if (!people.length) return { people: [], excluded, plan: new Map<string, string[]>() };
  const load = new Map<string, number>();
  const res = await db.execute(sql`
    select l.owner_id as id, count(*)::int as n from leads l join statuses s on s.key = l.status_key
    where not s.is_closed and l.owner_id in (${sql.join(people.map((p) => sql`${p.id}::uuid`), sql`, `)}) group by l.owner_id`);
  for (const r of (res as unknown as { rows: { id: string; n: number }[] }).rows) load.set(r.id, r.n);
  const plan = new Map<string, string[]>(people.map((p) => [p.id, []]));
  for (const id of leadIds) {
    const pick = [...people].sort((x, y) => (load.get(x.id) ?? 0) + plan.get(x.id)!.length - ((load.get(y.id) ?? 0) + plan.get(y.id)!.length) || x.name.localeCompare(y.name))[0];
    plan.get(pick.id)!.push(id);
  }
  return { people: people.map((p) => ({ ...p, open: load.get(p.id) ?? 0, gets: plan.get(p.id)!.length })), excluded, plan };
}
