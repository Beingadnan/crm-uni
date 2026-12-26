import { and, ne, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { activities, leads, routingRules, statuses, teamMembers, teams, type Lead, type TeamMember } from "../db/schema.ts";
import type { CrmSettings } from "./defaults.ts";
import { notify } from "./notify.ts";
import { istDate, nextShiftStart, onShift, startOfIstDay } from "./time.ts";
import { startCallClock } from "./callClock.ts";
import { isOnline } from "./presence.ts";

/** Serialises lead intake and assignment so two leads at once never break the turn order. */
export const ASSIGN_LOCK = 774_211;

export async function takeAssignLock(tx: DB) {
  await tx.execute(sql`select pg_advisory_xact_lock(${ASSIGN_LOCK})`);
}

type Candidate = TeamMember & { today: number; open: number; uncalled: number; branchOf: string | null };

function matches(rule: { match: Record<string, string[] | undefined> }, lead: Partial<Lead>): boolean {
  for (const [field, wanted] of Object.entries(rule.match)) {
    if (!wanted || wanted.length === 0) continue;
    const v = String((lead as Record<string, unknown>)[field] ?? "").toLowerCase();
    if (!wanted.some((w) => w.toLowerCase() === v)) return false;
  }
  return true;
}

/** Everyone who can take a new lead right now, with how many they got today and how many are open. */
export async function eligibleMembers(tx: DB, now: Date, excludeId?: string | null, maxUncalled = 0, onlyOnline = false): Promise<Candidate[]> {
  const today = istDate(now);
  const members = (
    await tx
      .select()
      .from(teamMembers)
      .where(and(eq(teamMembers.active, true), eq(teamMembers.receivesLeads, true), ne(teamMembers.role, "partner")))
      .orderBy(asc(teamMembers.createdAt))
  ).filter((m) => !onlyOnline || isOnline(m, now)); // signed in today and inside working hours
  const ids = members.map((m) => m.id);
  if (ids.length === 0) return [];

  const dayStart = startOfIstDay(now);
  const todayRows = await tx
    .select({ ownerId: leads.ownerId, n: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(inArray(leads.ownerId, ids), gte(leads.assignedAt, dayStart)))
    .groupBy(leads.ownerId);
  const openRows = await tx
    .select({ ownerId: leads.ownerId, n: sql<number>`count(*)::int` })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(and(inArray(leads.ownerId, ids), eq(statuses.isClosed, false)))
    .groupBy(leads.ownerId);
  // New leads they have not called yet: with a limit set, people at it wait until they call some.
  const uncalledRows = await tx
    .select({ ownerId: leads.ownerId, n: sql<number>`count(*)::int` })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(and(inArray(leads.ownerId, ids), eq(statuses.isClosed, false), eq(leads.attempts, 0), isNull(leads.firstContactedAt)))
    .groupBy(leads.ownerId);
  const uncalledBy = new Map(uncalledRows.map((r) => [r.ownerId, r.n]));
  const todayBy = new Map(todayRows.map((r) => [r.ownerId, r.n]));
  const openBy = new Map(openRows.map((r) => [r.ownerId, r.n]));
  const teamBranch = new Map((await tx.select({ id: teams.id, branch: teams.branch }).from(teams)).map((t) => [t.id, t.branch]));

  return members
    .filter((m) => m.id !== excludeId)
    .filter((m) => !m.onLeaveUntil || m.onLeaveUntil < today)
    .map((m) => ({
      ...m,
      today: todayBy.get(m.id) ?? 0,
      open: openBy.get(m.id) ?? 0,
      uncalled: uncalledBy.get(m.id) ?? 0,
      branchOf: m.branch ?? (m.teamId ? (teamBranch.get(m.teamId) ?? null) : null),
    }))
    .filter((m) => m.today < m.dailyCap && (!m.maxOpen || m.open < m.maxOpen) && (!maxUncalled || m.uncalled < maxUncalled));
}

/** Backup people: active and not on leave, ignoring their limits and shifts. */
async function fallbackPool(tx: DB, ids: string[], now: Date, excludeId?: string | null, onlyOnline = false): Promise<Candidate[]> {
  if (!ids.length) return [];
  const today = istDate(now);
  const rows = await tx
    .select()
    .from(teamMembers)
    .where(and(inArray(teamMembers.id, ids), eq(teamMembers.active, true), ne(teamMembers.role, "partner")));
  return rows
    .filter((m) => m.id !== excludeId && (!m.onLeaveUntil || m.onLeaveUntil < today) && (!onlyOnline || isOnline(m, now)))
    .map((m) => ({ ...m, today: 0, open: 0, uncalled: 0, branchOf: m.branch }));
}

/** Admissions per lead assigned over the last 30 days, smoothed so new people aren't starved. */
async function conversionScores(tx: DB, ids: string[], now: Date) {
  if (!ids.length) return new Map<string, number>();
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const rows = await tx
    .select({
      ownerId: leads.ownerId,
      assigned: sql<number>`count(*)::int`,
      admitted: sql<number>`count(*) filter (where ${statuses.isAdmitted})::int`,
    })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(and(inArray(leads.ownerId, ids), gte(leads.assignedAt, since)))
    .groupBy(leads.ownerId);
  return new Map(rows.map((r) => [r.ownerId as string, (r.admitted + 1) / (r.assigned + 10)]));
}

/** Picks who gets the lead. Returns null when nobody can take it (it waits in the unassigned queue). */
export async function pickAssignee(
  tx: DB,
  lead: Partial<Lead>,
  cfg: CrmSettings,
  now: Date,
  excludeId?: string | null,
): Promise<{ member: Candidate; rule: string | null } | null> {
  // Nobody signed in for today: the lead waits and goes to the first person who signs in.
  const onlyOnline = cfg.distribution.onlySignedIn ?? true;
  let pool = await eligibleMembers(tx, now, excludeId, cfg.distribution.maxUncalled ?? 0, onlyOnline);
  let ruleName: string | null = null;
  if (pool.length === 0) {
    pool = await fallbackPool(tx, cfg.distribution.fallbackIds ?? [], now, excludeId, onlyOnline);
    if (pool.length === 0) return null;
    ruleName = "backup";
    const t0 = (m: Candidate) => m.lastAssignedAt?.getTime() ?? 0;
    pool.sort((a, b) => t0(a) - t0(b));
    return { member: pool[0], rule: ruleName };
  }

  const rules = await tx
    .select()
    .from(routingRules)
    .where(eq(routingRules.active, true))
    .orderBy(asc(routingRules.priority), asc(routingRules.createdAt));
  for (const r of rules) {
    if (!matches(r, lead)) continue;
    const inRule = pool.filter(
      (m) =>
        r.memberIds.includes(m.id) ||
        (m.teamId !== null && r.teamIds.includes(m.teamId)) ||
        (!!r.branch && m.branchOf?.toLowerCase() === r.branch.toLowerCase()),
    );
    if (inRule.length) {
      pool = inRule;
      ruleName = r.name;
    }
    break; // first matching rule decides; if nobody in it can take leads, everyone shares it
  }

  if (cfg.distribution.preferOnShift) {
    const onNow = pool.filter((m) => onShift(m, now));
    if (onNow.length) pool = onNow;
  }

  const t = (m: Candidate) => m.lastAssignedAt?.getTime() ?? 0;
  const mode = cfg.distribution.mode;
  if (mode === "random") {
    return { member: pool[Math.floor(Math.random() * pool.length)], rule: ruleName };
  }
  if (mode === "weighted" || mode === "performance") {
    // Smooth weighted turns: whoever is furthest below their share of today's leads goes next.
    const score = mode === "performance" ? await conversionScores(tx, pool.map((m) => m.id), now) : null;
    const w = (m: Candidate) => (score ? Math.max(0.05, score.get(m.id) ?? 0.1) : Math.max(1, m.weight));
    pool.sort((a, b) => (a.today + 1) / w(a) - (b.today + 1) / w(b) || t(a) - t(b));
    return { member: pool[0], rule: ruleName };
  }
  pool.sort((a, b) => (mode === "load_balanced" ? a.open - b.open || t(a) - t(b) || a.today - b.today : t(a) - t(b) || a.today - b.today));
  return { member: pool[0], rule: ruleName };
}

/** Gives the lead to someone. Call inside a transaction that holds the assign lock. */
export async function assignLead(
  tx: DB,
  lead: Lead,
  cfg: CrmSettings,
  now: Date,
  opts: { actorId?: string | null; reason?: string; excludeId?: string | null; why?: string; meta?: Record<string, unknown> } = {},
): Promise<TeamMember | null> {
  const pick = await pickAssignee(tx, lead, cfg, now, opts.excludeId);
  if (!pick) return null;
  const m = pick.member;
  const firstCall = nextShiftStart(m, now);
  await tx
    .update(leads)
    .set({
      ownerId: m.id,
      ...(lead.statusKey === "new_enquiry" ? { statusKey: "assigned", stageChangedAt: now } : {}),
      assignedAt: now,
      nextFollowUpAt: lead.nextFollowUpAt && lead.nextFollowUpAt > firstCall ? lead.nextFollowUpAt : firstCall,
      slaAlertedAt: null,
      updatedAt: now,
    })
    .where(eq(leads.id, lead.id));
  await tx.update(teamMembers).set({ lastAssignedAt: now }).where(eq(teamMembers.id, m.id));
  await startCallClock(tx, lead.id, m, cfg, now);
  await tx.insert(activities).values({
    leadId: lead.id,
    actorId: opts.actorId ?? null,
    type: lead.ownerId ? "reassigned" : "assigned",
    body: `Given to ${m.name}${opts.reason ? ` (${opts.reason})` : ""}`,
    meta: { to: m.id, from: lead.ownerId, rule: pick.rule, mode: cfg.distribution.mode, ...(opts.why ? { why: opts.why } : {}), ...(opts.meta ?? {}) },
    createdAt: now,
  });
  await notify(tx, [m.id], {
    type: lead.ownerId ? "reassigned" : "assigned",
    leadId: lead.id,
    title: `New lead: ${lead.name}`,
    body: [lead.course, lead.city].filter(Boolean).join(", ") || null,
  }, now);
  return m;
}
