import { and, eq, gte, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { activities, leads, settings, statuses, tasks, teamMembers, type TeamMember } from "../db/schema.ts";
import { notify, supervisorsOf } from "./notify.ts";
import { awayPeriods, minutesOutside } from "./availability.ts";
import type { Monitoring } from "./defaults.ts";
import { hhmm, ist, istDate, isHoliday, onShift, startOfIstDay } from "./time.ts";
import { isSignedIn } from "./presence.ts";

/**
 * What each person did in one India day, worked out from what they logged in the CRM. This can show
 * patterns (no activity, bursts, empty notes) but cannot prove a phone call happened; call-log or
 * telephony data is needed for that.
 */

export type DayStat = {
  memberId: string;
  firstAt: Date | null;
  lastAt: Date | null;
  calls: number;
  spoke: number;
  talkSec: number;
  spokeNoNote: number;
  whatsapp: number;
  notes: number;
  stageChanges: number;
  leadsTouched: number;
  /** Calls per India hour, 0–23. */
  hourly: number[];
  /** Most calls logged in any 5-minute window. */
  burst: number;
  /** Longest stretch with no activity during the shift so far, in minutes. */
  longestGapMin: number;
  /** Follow-ups that fell due today and are still waiting. */
  pendingDue: number;
  /** Students they called or messaged today. */
  doneToday: number;
  overdueNow: number;
  uncalledNew: number;
  admissions: number;
  /** Minutes on a break or in a meeting (as they set it). */
  breakMin: number;
  meetingMin: number;
  /** Their open students whose follow-up was moved 3+ times without a call. */
  pushedLeads: number;
  /** Open tasks past their due time. */
  tasksOverdue: number;
  /** Tasks they finished this day. */
  tasksDone: number;
};

export type Flag = { level: "red" | "amber"; text: string };
export type Presence = "active" | "idle" | "not_started" | "signed_out" | "break" | "meeting" | "off_shift" | "on_leave" | "inactive";


const MIN = 60_000;

export async function dayStats(db: DB, members: Pick<TeamMember, "id" | "workStart" | "workEnd" | "workDays">[], day: Date, now = new Date()): Promise<Map<string, DayStat>> {
  const ids = members.map((m) => m.id);
  const out = new Map<string, DayStat>();
  if (!ids.length) return out;
  const from = startOfIstDay(day);
  const to = new Date(from.getTime() + 24 * 60 * MIN);
  const until = now < to ? now : to;

  const acts = await db
    .select({ actorId: activities.actorId, leadId: activities.leadId, type: activities.type, outcome: activities.outcome, body: activities.body, meta: activities.meta, createdAt: activities.createdAt })
    .from(activities)
    .where(and(inArray(activities.actorId, ids), gte(activities.createdAt, from), lt(activities.createdAt, to)))
    .orderBy(activities.createdAt);

  const open = await db
    .select({
      ownerId: leads.ownerId,
      due: sql<number>`count(*) filter (where ${leads.nextFollowUpAt} >= ${from} and ${leads.nextFollowUpAt} < ${until})::int`,
      overdue: sql<number>`count(*) filter (where ${leads.nextFollowUpAt} < ${new Date(now.getTime() - 15 * MIN)})::int`,
      uncalled: sql<number>`count(*) filter (where ${leads.attempts} = 0 and ${leads.firstContactedAt} is null)::int`,
      pushed: sql<number>`count(*) filter (where ${leads.pushCount} >= 3)::int`,
    })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(and(inArray(leads.ownerId, ids), eq(statuses.isClosed, false), isNotNull(leads.ownerId)))
    .groupBy(leads.ownerId);
  const openBy = new Map(open.map((r) => [r.ownerId, r]));

  const admitted = await db
    .select({ ownerId: leads.ownerId, n: sql<number>`count(*)::int` })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(and(inArray(leads.ownerId, ids), eq(statuses.isAdmitted, true), gte(leads.stageChangedAt, from), lt(leads.stageChangedAt, to)))
    .groupBy(leads.ownerId);
  const admittedBy = new Map(admitted.map((r) => [r.ownerId, r.n]));
  const away = await awayPeriods(db, ids, from, until);
  const tasksLate = await db
    .select({ id: tasks.assigneeId, n: sql<number>`count(*)::int` })
    .from(tasks)
    .where(and(inArray(tasks.assigneeId, ids), inArray(tasks.status, ["open", "in_progress", "waiting", "blocked"]), lt(tasks.dueAt, now)))
    .groupBy(tasks.assigneeId);
  const tasksFin = await db
    .select({ id: tasks.doneBy, n: sql<number>`count(*)::int` })
    .from(tasks)
    .where(and(inArray(tasks.doneBy, ids), eq(tasks.status, "done"), gte(tasks.doneAt, from), lt(tasks.doneAt, to)))
    .groupBy(tasks.doneBy);
  const lateBy = new Map(tasksLate.map((r) => [r.id, r.n]));
  const finBy = new Map(tasksFin.map((r) => [r.id, r.n]));

  for (const m of members) {
    const mine = acts.filter((a) => a.actorId === m.id);
    const calls = mine.filter((a) => a.type === "call");
    const hourly = Array<number>(24).fill(0);
    for (const c of calls) hourly[Math.floor(ist(c.createdAt).minutes / 60)]++;
    let burst = 0;
    for (let i = 0, j = 0; i < calls.length; i++) {
      while (calls[i].createdAt.getTime() - calls[j].createdAt.getTime() > 5 * MIN) j++;
      burst = Math.max(burst, i - j + 1);
    }
    // Gaps inside the shift, counting from shift start (or first activity) to now / shift end.
    const start = new Date(from.getTime() + hhmm(m.workStart) * MIN);
    const end = new Date(Math.min(from.getTime() + hhmm(m.workEnd) * MIN, until.getTime()));
    let longest = 0;
    const off = away.get(m.id) ?? [];
    const workDay = m.workDays.includes(ist(from).dow) && !isHoliday(from);
    if (workDay && end > start) {
      // Breaks and meetings don't count as gaps.
      let prev = start;
      for (const a of mine) {
        if (a.createdAt < start || a.createdAt > end) continue;
        longest = Math.max(longest, minutesOutside(prev, a.createdAt, off));
        prev = a.createdAt;
      }
      longest = Math.max(longest, minutesOutside(prev, end, off));
    }
    const awayMin = (k: string) => Math.round(off.filter((x) => x.status === k).reduce((n, x) => n + (x.end.getTime() - x.start.getTime()), 0) / MIN);
    const done = new Set(mine.filter((a) => a.type === "call" || a.type === "whatsapp").map((a) => a.leadId));
    const o = openBy.get(m.id);
    out.set(m.id, {
      memberId: m.id,
      firstAt: mine[0]?.createdAt ?? null,
      lastAt: mine.at(-1)?.createdAt ?? null,
      calls: calls.length,
      spoke: calls.filter((c) => c.outcome === "spoke").length,
      talkSec: calls.reduce((s, c) => s + (Number((c.meta as { durationSec?: number } | null)?.durationSec) || 0), 0),
      spokeNoNote: calls.filter((c) => c.outcome === "spoke" && !(c.body ?? "").trim()).length,
      whatsapp: mine.filter((a) => a.type === "whatsapp").length,
      notes: mine.filter((a) => a.type === "note").length,
      stageChanges: mine.filter((a) => a.type === "status_change").length,
      leadsTouched: new Set(mine.map((a) => a.leadId)).size,
      hourly,
      burst,
      longestGapMin: Math.round(longest / MIN),
      pendingDue: o?.due ?? 0,
      doneToday: done.size,
      overdueNow: o?.overdue ?? 0,
      uncalledNew: o?.uncalled ?? 0,
      admissions: admittedBy.get(m.id) ?? 0,
      breakMin: awayMin("break"),
      meetingMin: awayMin("meeting"),
      pushedLeads: o?.pushed ?? 0,
      tasksOverdue: lateBy.get(m.id) ?? 0,
      tasksDone: finBy.get(m.id) ?? 0,
    });
  }
  return out;
}

/** Where someone is right now (for today only). */
export function presenceOf(
  m: Pick<TeamMember, "active" | "onLeaveUntil" | "workStart" | "workEnd" | "workDays" | "availability" | "availabilitySince" | "signedInAt" | "receivesLeads">,
  s: DayStat | undefined,
  cfg: Monitoring,
  now = new Date(),
  /** The "only signed-in counsellors get leads" setting: when off, signing in doesn't matter. */
  needsSignIn = true,
): { state: Presence; mins: number } {
  if (!m.active) return { state: "inactive", mins: 0 };
  if (m.onLeaveUntil && m.onLeaveUntil >= istDate(now)) return { state: "on_leave", mins: 0 };
  // On shift but not signed in today: gets no leads. Only for people who take leads.
  if (needsSignIn && m.receivesLeads && onShift(m, now) && !isSignedIn(m, now)) {
    const shiftStart = startOfIstDay(now).getTime() + hhmm(m.workStart) * MIN;
    return { state: "signed_out", mins: Math.max(0, Math.floor((now.getTime() - shiftStart) / MIN)) };
  }
  if (m.availability !== "available") return { state: m.availability, mins: m.availabilitySince ? Math.max(0, Math.floor((now.getTime() - m.availabilitySince.getTime()) / MIN)) : 0 };
  // Coming back from a break or meeting restarts the clock.
  const back = m.availabilitySince && s?.lastAt && m.availabilitySince > s.lastAt ? m.availabilitySince : s?.lastAt;
  const since = back ? Math.floor((now.getTime() - back.getTime()) / MIN) : null;
  if (!onShift(m, now)) return { state: "off_shift", mins: since ?? 0 };
  if (since === null) {
    const shiftStart = startOfIstDay(now).getTime() + hhmm(m.workStart) * MIN;
    return { state: "not_started", mins: Math.max(0, Math.floor((now.getTime() - shiftStart) / MIN)) };
  }
  return since >= cfg.idleMinutes ? { state: "idle", mins: since } : { state: "active", mins: since };
}

/** Patterns worth a manager's look, with the reason in plain words. Most serious first. */
export function flagsFor(s: DayStat, p: { state: Presence; mins: number }, cfg: Monitoring): Flag[] {
  const f: Flag[] = [];
  const waiting = s.overdueNow + s.uncalledNew;
  if (p.state === "not_started" && p.mins >= cfg.idleMinutes) f.push({ level: "red", text: `Not started, ${fmtMins(p.mins)} into the shift` });
  if (p.state === "idle" && waiting > 0) f.push({ level: "red", text: `No activity for ${p.mins} min, ${waiting} student${waiting === 1 ? "" : "s"} waiting` });
  if (s.burst >= cfg.burstCalls) f.push({ level: "red", text: `${s.burst} calls logged within 5 minutes` });
  if (s.calls >= 15 && s.spoke === 0) f.push({ level: "amber", text: `${s.calls} calls, none answered` });
  if (s.spokeNoNote >= 3) f.push({ level: "amber", text: `${s.spokeNoNote} conversations saved with no note` });
  if (s.overdueNow >= 10) f.push({ level: "amber", text: `${s.overdueNow} follow-ups overdue` });
  if (s.tasksOverdue > 0) f.push({ level: "amber", text: `${s.tasksOverdue} task${s.tasksOverdue === 1 ? "" : "s"} overdue` });
  if (s.breakMin > cfg.maxBreakMinutes) f.push({ level: "amber", text: `${fmtMins(s.breakMin)} on break today` });
  if (s.pushedLeads > 0) f.push({ level: "amber", text: `${s.pushedLeads} student${s.pushedLeads === 1 ? "" : "s"} moved 3+ times without a call` });
  if (s.uncalledNew >= 5 && p.state !== "on_leave") f.push({ level: "amber", text: `${s.uncalledNew} new students not called yet` });
  if (s.longestGapMin >= Math.max(90, cfg.idleMinutes * 2) && s.firstAt && !f.some((x) => x.text.startsWith("No activity"))) {
    f.push({ level: "amber", text: `A ${fmtMins(s.longestGapMin)} gap with no activity today` });
  }
  return f.sort((a, b) => (a.level === b.level ? 0 : a.level === "red" ? -1 : 1));
}

export const fmtMins = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`);

export const PRESENCE_LABEL: Record<Presence, string> = {
  active: "Working",
  idle: "Idle",
  not_started: "Not started",
  signed_out: "Not signed in",
  break: "On break",
  meeting: "In a meeting",
  off_shift: "Off shift",
  on_leave: "On leave",
  inactive: "Disabled",
};

/* ---------- Alerts from the tick ---------- */

type MonitorState = { idle: Record<string, string>; summaryDate: string | null; unassignedAt?: string | null };
const STATE_KEY = "monitorState";
const REALERT_MS = 2 * 60 * MIN;

async function loadState(db: DB): Promise<MonitorState> {
  const [row] = await db.select().from(settings).where(eq(settings.key, STATE_KEY));
  const v = (row?.value ?? {}) as Partial<MonitorState>;
  return { idle: v.idle ?? {}, summaryDate: v.summaryDate ?? null, unassignedAt: v.unassignedAt ?? null };
}
async function saveState(db: DB, s: MonitorState) {
  await db
    .insert(settings)
    .values({ key: STATE_KEY, value: s, updatedAt: new Date() })
    .onConflictDoUpdate({ target: settings.key, set: { value: s, updatedAt: new Date() } });
}

/**
 * Tells team leaders and admins (and the person) when someone on shift has done nothing for a while
 * with students waiting, at most every 2 hours per person; and sends the owner and admins one
 * summary of the day at the set time.
 */
export async function runMonitoring(db: DB, cfg: Monitoring, now = new Date(), needsSignIn = true) {
  const people = await db
    .select()
    .from(teamMembers)
    .where(and(eq(teamMembers.active, true), eq(teamMembers.receivesLeads, true), ne(teamMembers.role, "partner"), isNull(teamMembers.deletedAt)));
  const state = await loadState(db);
  // Leads nobody could take for over an hour: tell the owner, at most every 2 hours.
  const lastWait = state.unassignedAt ? new Date(state.unassignedAt).getTime() : 0;
  if (now.getTime() - lastWait >= REALERT_MS) {
    const res = await db.execute(sql`
      select count(*)::int as n, min(l.created_at) as oldest from leads l join statuses s on s.key = l.status_key
      where l.owner_id is null and not s.is_closed and l.created_at < ${new Date(now.getTime() - 3_600_000)} and l.created_at > ${new Date(now.getTime() - 30 * 86_400_000)}`);
    const [w] = (res as unknown as { rows: { n: number; oldest: string | null }[] }).rows;
    if (w && w.n > 0) {
      const owners = await db.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.active, true), inArray(teamMembers.role, ["super_admin", "admin"]), isNull(teamMembers.deletedAt)));
      await notify(db, owners.map((o) => o.id), { type: "stage_alert", title: `${w.n} lead${w.n === 1 ? " is" : "s are"} waiting for a counsellor`, body: "No one could take them automatically. Open All Leads, Unassigned, to give them out." }, now);
      state.unassignedAt = now.toISOString();
    }
  }

  if (!people.length) {
    await saveState(db, state);
    return { idleAlerts: 0, summary: false };
  }
  const stats = await dayStats(db, people, now, now);
  let idleAlerts = 0;

  if (cfg.idleMinutes > 0) {
    for (const p of people) {
      const s = stats.get(p.id)!;
      const pr = presenceOf(p, s, cfg, now, needsSignIn);
      const waiting = s.overdueNow + s.uncalledNew;
      const stuck = (pr.state === "idle" || pr.state === "not_started" || pr.state === "signed_out") && pr.mins >= cfg.idleMinutes && waiting > 0;
      if (!stuck) continue;
      const last = state.idle[p.id] ? new Date(state.idle[p.id]).getTime() : 0;
      if (now.getTime() - last < REALERT_MS) continue;
      const what =
        pr.state === "signed_out"
          ? `hasn't signed in (${fmtMins(pr.mins)} into the shift)`
          : pr.state === "not_started"
            ? `hasn't started (${fmtMins(pr.mins)} into the shift)`
            : `has logged nothing for ${fmtMins(pr.mins)}`;
      const bosses = (await supervisorsOf(db, p)).filter((id) => id !== p.id);
      await notify(db, bosses, { type: "idle", title: `${p.name} ${what}`, body: `${s.overdueNow} overdue follow-ups and ${s.uncalledNew} new students waiting.` }, now);
      await notify(db, [p.id], { type: "idle", title: `${waiting} student${waiting === 1 ? " is" : "s are"} waiting for your call`, body: "Open My Dashboard and start with the first card." }, now);
      state.idle[p.id] = now.toISOString();
      idleAlerts++;
    }
  }

  let summary = false;
  const today = istDate(now);
  if (cfg.summaryAt && /^\d{1,2}:\d{2}$/.test(cfg.summaryAt) && state.summaryDate !== today && ist(now).minutes >= hhmm(cfg.summaryAt)) {
    const worked = people.filter((p) => (p.workDays.includes(ist(now).dow) && !isHoliday(now)) || (stats.get(p.id)?.calls ?? 0) > 0);
    if (worked.length) {
      const rows = worked.map((p) => {
        const s = stats.get(p.id)!;
        const flags = flagsFor(s, { state: "off_shift", mins: 0 }, cfg).filter((f) => !/^\d+ (follow-ups|new students)/.test(f.text));
        return { p, s, flags };
      });
      const tot = (k: "calls" | "spoke" | "admissions" | "overdueNow") => rows.reduce((n, r) => n + r.s[k], 0);
      const quiet = rows.filter((r) => r.s.calls === 0 && !(r.p.onLeaveUntil && r.p.onLeaveUntil >= today));
      const lines = [
        `${tot("calls")} calls, ${tot("spoke")} answered, ${tot("admissions")} admissions. ${tot("overdueNow")} follow-ups overdue now.`,
        ...rows
          .filter((r) => r.flags.length)
          .slice(0, 5)
          .map((r) => `${r.p.name}: ${r.flags.map((f) => f.text.toLowerCase()).join("; ")}.`),
        quiet.length ? `No calls: ${quiet.map((r) => r.p.name).join(", ")}.` : "",
        `Top: ${[...rows].sort((a, b) => b.s.spoke - a.s.spoke || b.s.calls - a.s.calls)[0]?.p.name ?? ""}.`,
      ].filter(Boolean);
      const admins = await db
        .select({ id: teamMembers.id })
        .from(teamMembers)
        .where(and(eq(teamMembers.active, true), inArray(teamMembers.role, ["super_admin", "admin"]), isNull(teamMembers.deletedAt)));
      await notify(db, admins.map((a) => a.id), { type: "daily_summary", title: `Team summary, ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(now)}`, body: lines.join(" ").slice(0, 900) }, now);
      summary = true;
    }
    state.summaryDate = today;
  }

  // Drop alerts older than a day so the saved state stays small.
  for (const [k, v] of Object.entries(state.idle)) if (now.getTime() - new Date(v).getTime() > 24 * 60 * MIN) delete state.idle[k];
  await saveState(db, state);
  return { idleAlerts, summary };
}
