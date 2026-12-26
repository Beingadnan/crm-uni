import { and, asc, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import {
  activities,
  appointments,
  automationRuns,
  automations,
  courses,
  leadDocuments,
  leads,
  statuses,
  teamMembers,
  type Automation,
  type AutomationAction,
  type AutomationCondition,
  type AutomationTrigger,
  type Lead,
} from "../db/schema.ts";
import { assignLead, takeAssignLock } from "./assign.ts";
import type { CrmSettings } from "./defaults.ts";
import { notify, supervisorsOf } from "./notify.ts";
import { getSettings } from "./settings.ts";
import { startCallClock } from "./callClock.ts";

export const TRIGGER_LABEL: Record<AutomationTrigger, string> = {
  lead_created: "A new lead arrives",
  lead_assigned: "A lead is given to someone",
  stage_changed: "A lead moves to a stage",
  lead_untouched: "A new lead is not called for a while",
  follow_up_overdue: "A follow-up is overdue",
  payment_recorded: "A fee payment is recorded",
  documents_complete: "All documents are verified",
  application_submitted: "An application is submitted",
};

export const ACTION_LABEL: Record<AutomationAction["type"], string> = {
  notify: "Send a notification",
  follow_up: "Make sure there is a follow-up",
  set_priority: "Set the priority",
  change_stage: "Move to a stage",
  reassign: "Give the lead to someone else",
  add_note: "Add a note to the timeline",
  create_checklist: "Create the document checklist",
  book_appointment: "Book an appointment",
};

export const CONDITION_FIELDS: Record<AutomationCondition["field"], string> = {
  source: "Source",
  course: "Course",
  university: "University",
  state: "State",
  city: "City",
  campaign: "Campaign",
  priority: "Priority",
  stage: "Current stage",
  has_partner: "Brought by a partner",
};

/** Actions an automation takes can trigger other automations, but only this deep, so rules can't loop. */
const MAX_DEPTH = 2;

function fieldValue(lead: Lead, f: AutomationCondition["field"]): string {
  if (f === "has_partner") return lead.partnerId ? "yes" : "no";
  if (f === "stage") return lead.statusKey;
  return String((lead as Record<string, unknown>)[f] ?? "");
}

export function conditionsMatch(lead: Lead, conds: AutomationCondition[]): boolean {
  return conds.every((c) => {
    const v = fieldValue(lead, c.field).toLowerCase();
    const list = c.values.map((x) => x.toLowerCase().trim()).filter(Boolean);
    if (c.op === "is") return list.length === 0 || list[0] === v;
    const hit = list.includes(v);
    return c.op === "in" ? hit : !hit;
  });
}

function fill(text: string, lead: Lead, extra: Record<string, string>) {
  return text.replace(/\{(\w+)\}/g, (_, k: string) => extra[k] ?? String((lead as Record<string, unknown>)[k] ?? ""));
}

/** The documents a student needs: their course's own list, otherwise the standard list. */
export async function documentsFor(db: DB, lead: Pick<Lead, "course" | "university">, cfg: CrmSettings): Promise<string[]> {
  if (lead.course) {
    const [c] = await db
      .select({ documents: courses.documents })
      .from(courses)
      .where(and(sql`lower(${courses.name}) = ${lead.course.toLowerCase()}`, lead.university ? sql`lower(${courses.university}) = ${lead.university.toLowerCase()}` : undefined))
      .limit(1);
    if (c?.documents.length) return c.documents;
  }
  return cfg.documentTypes;
}

export async function createChecklist(db: DB, lead: Lead, cfg: CrmSettings, actorId: string | null, now = new Date()) {
  const names = await documentsFor(db, lead, cfg);
  if (!names.length) return 0;
  const made = await db
    .insert(leadDocuments)
    .values(names.map((name) => ({ leadId: lead.id, name, createdAt: now })))
    .onConflictDoNothing()
    .returning({ id: leadDocuments.id });
  if (made.length) {
    await db.insert(activities).values({ leadId: lead.id, actorId, type: "document", body: `Document checklist created (${made.length} items)`, createdAt: now });
  }
  return made.length;
}

async function runActions(db: DB, a: Automation, leadId: string, cfg: CrmSettings, now: Date, depth: number): Promise<string> {
  const done: string[] = [];
  const then: { trigger: AutomationTrigger; stageKey?: string }[] = [];
  await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId));
    if (!lead) throw new Error("Lead no longer exists");
    const [owner] = lead.ownerId ? await tx.select().from(teamMembers).where(eq(teamMembers.id, lead.ownerId)) : [];
    const [st] = await tx.select().from(statuses).where(eq(statuses.key, lead.statusKey));
    const vars = { owner: owner?.name ?? "nobody", stage: st?.label ?? lead.statusKey, ref: String(lead.ref) };
    const log = (body: string) => tx.insert(activities).values({ leadId, type: "automation", body: `${a.name}: ${body}`, meta: { automation: a.id }, createdAt: now });

    for (const act of a.actions) {
      switch (act.type) {
        case "notify": {
          let to: string[] = [];
          if (act.to === "owner") to = owner ? [owner.id] : [];
          else if (act.to === "supervisors") to = await supervisorsOf(tx, owner);
          else if (act.to === "member" && act.memberId) to = [act.memberId];
          else {
            const roles = act.to === "finance" ? ["finance"] : act.to === "admins" ? ["super_admin", "admin"] : ["admissions_officer"]; // "admissions"
            to = (await tx.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.active, true), inArray(teamMembers.role, roles as ("finance" | "admin")[])))).map((r) => r.id);
          }
          await notify(tx, to, { type: "automation", leadId, title: fill(act.message || a.name, lead, vars).slice(0, 200), body: `${lead.name}, ${vars.stage}` }, now);
          done.push(`notified ${to.length}`);
          break;
        }
        case "follow_up": {
          if (st?.isClosed) break;
          const at = new Date(now.getTime() + Math.max(0, act.inHours) * 3_600_000);
          if (!lead.nextFollowUpAt || lead.nextFollowUpAt > at) {
            await tx.update(leads).set({ nextFollowUpAt: at, updatedAt: now }).where(eq(leads.id, leadId));
            await tx.insert(activities).values({ leadId, type: "follow_up_set", body: act.note || `Set by ${a.name}`, meta: { at: at.toISOString(), automation: a.id }, createdAt: now });
            done.push("follow-up set");
          }
          break;
        }
        case "set_priority":
          if (lead.priority !== act.priority) {
            await tx.update(leads).set({ priority: act.priority, updatedAt: now }).where(eq(leads.id, leadId));
            await log(`priority set to ${act.priority}`);
            done.push("priority");
          }
          break;
        case "change_stage": {
          const [to] = await tx.select().from(statuses).where(eq(statuses.key, act.stageKey));
          if (!to) throw new Error(`Stage "${act.stageKey}" no longer exists`);
          if (to.key === lead.statusKey) break;
          const missing = missingFields(lead, to.requiredFields);
          if (missing.length) throw new Error(`Can't move to ${to.label}: ${missing.join(", ")} missing`);
          await tx
            .update(leads)
            .set({ statusKey: to.key, stageChangedAt: now, updatedAt: now, ...(to.isClosed ? { nextFollowUpAt: null } : { closeReason: null }) })
            .where(eq(leads.id, leadId));
          await tx.insert(activities).values({ leadId, type: "status_change", body: `${st?.label ?? lead.statusKey} to ${to.label} (${a.name})`, meta: { from: lead.statusKey, to: to.key, automation: a.id }, createdAt: now });
          then.push({ trigger: "stage_changed", stageKey: to.key });
          done.push(`moved to ${to.label}`);
          break;
        }
        case "reassign": {
          await takeAssignLock(tx);
          if (act.memberId) {
            const [m] = await tx.select().from(teamMembers).where(and(eq(teamMembers.id, act.memberId), eq(teamMembers.active, true)));
            if (!m) throw new Error("The person to give it to is no longer active");
            if (m.id === lead.ownerId) break;
            await tx.update(leads).set({ ownerId: m.id, assignedAt: now, slaAlertedAt: null, updatedAt: now }).where(eq(leads.id, leadId));
            await startCallClock(tx, leadId, m, cfg, now);
            await tx.insert(activities).values({ leadId, type: "reassigned", body: `Given to ${m.name} (${a.name})`, meta: { to: m.id, from: lead.ownerId, automation: a.id }, createdAt: now });
            await notify(tx, [m.id], { type: "reassigned", leadId, title: `New lead: ${lead.name}`, body: a.name }, now);
            done.push(`given to ${m.name}`);
          } else {
            const m = await assignLead(tx, lead, cfg, now, { reason: a.name, excludeId: lead.ownerId });
            done.push(m ? `given to ${m.name}` : "nobody free to take it");
          }
          break;
        }
        case "add_note":
          await tx.insert(activities).values({ leadId, type: "note", body: fill(act.text, lead, vars).slice(0, 2000), meta: { automation: a.id }, createdAt: now });
          done.push("note");
          break;
        case "create_checklist": {
          const n = await createChecklist(tx, lead, cfg, null, now);
          done.push(`${n} documents`);
          break;
        }
        case "book_appointment": {
          if (!lead.ownerId) throw new Error("No counsellor to book with");
          const start = new Date(Math.ceil((now.getTime() + act.inHours * 3_600_000) / 3_600_000) * 3_600_000);
          await tx.insert(appointments).values({ leadId, ownerId: lead.ownerId, kind: act.kind || "counselling", startsAt: start, note: `Booked by ${a.name}`, createdAt: now });
          await log(`${act.kind || "counselling"} booked`);
          done.push("appointment");
          break;
        }
      }
    }
  });
  for (const t of then) await fireEvent(db, t.trigger, leadId, { cfg, now, stageKey: t.stageKey, depth: depth + 1 });
  return done.join(", ") || "nothing to do";
}

async function record(db: DB, a: Automation, leadId: string | null, status: "ok" | "failed" | "skipped", detail: string, now: Date, dedupeKey?: string) {
  if (!dedupeKey) await db.insert(automationRuns).values({ automationId: a.id, leadId, status, detail: detail.slice(0, 500), createdAt: now });
  else await db.update(automationRuns).set({ status, detail: detail.slice(0, 500) }).where(and(eq(automationRuns.automationId, a.id), eq(automationRuns.dedupeKey, dedupeKey), leadId ? eq(automationRuns.leadId, leadId) : isNull(automationRuns.leadId)));
  await db
    .update(automations)
    .set({
      runs: sql`${automations.runs} + 1`,
      lastRunAt: now,
      ...(status === "failed" ? { failures: sql`${automations.failures} + 1`, lastError: detail.slice(0, 500) } : {}),
    })
    .where(eq(automations.id, a.id));
  if (status === "failed") {
    // Tell admins, but at most once an hour per automation.
    const [{ recent }] = await db
      .select({ recent: sql<number>`count(*)::int` })
      .from(automationRuns)
      .where(and(eq(automationRuns.automationId, a.id), eq(automationRuns.status, "failed"), sql`${automationRuns.createdAt} > ${new Date(now.getTime() - 3_600_000)}`));
    if (recent <= 1) {
      const admins = await db.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.active, true), inArray(teamMembers.role, ["super_admin", "admin"])));
      await notify(db, admins.map((x) => x.id), { type: "automation", leadId, title: `Automation failed: ${a.name}`, body: detail.slice(0, 200) }, now);
    }
  }
}

async function runOne(db: DB, a: Automation, leadId: string, cfg: CrmSettings, now: Date, depth: number, dedupeKey?: string) {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
  if (!lead) return;
  if (!conditionsMatch(lead, a.conditions)) {
    if (dedupeKey) await record(db, a, leadId, "skipped", "conditions not met", now, dedupeKey);
    return;
  }
  try {
    const detail = await runActions(db, a, leadId, cfg, now, depth);
    await record(db, a, leadId, "ok", detail, now, dedupeKey);
  } catch (e) {
    await record(db, a, leadId, "failed", e instanceof Error ? e.message : String(e), now, dedupeKey);
  }
}

/**
 * Runs the automations for an event that just happened. Call after the change is saved.
 * A failing automation never undoes the change that triggered it; it is logged and admins are told.
 */
export async function fireEvent(
  db: DB,
  trigger: AutomationTrigger,
  leadId: string | null | undefined,
  opts: { cfg?: CrmSettings; now?: Date; stageKey?: string; depth?: number } = {},
) {
  if (!leadId) return;
  const depth = opts.depth ?? 0;
  if (depth > MAX_DEPTH) return;
  const now = opts.now ?? new Date();
  const list = await db.select().from(automations).where(and(eq(automations.enabled, true), eq(automations.trigger, trigger))).orderBy(asc(automations.createdAt));
  if (!list.length) return;
  const cfg = opts.cfg ?? (await getSettings(db));
  for (const a of list) {
    if (trigger === "stage_changed" && a.triggerConfig.stageKey && a.triggerConfig.stageKey !== opts.stageKey) continue;
    await runOne(db, a, leadId, cfg, now, depth);
  }
}

/** For the tick: "not called for N minutes" and "follow-up overdue by N minutes", each once per situation. */
export async function runTimedAutomations(db: DB, cfg: CrmSettings, now = new Date()) {
  let n = 0;
  const list = await db
    .select()
    .from(automations)
    .where(and(eq(automations.enabled, true), inArray(automations.trigger, ["lead_untouched", "follow_up_overdue"])));
  for (const a of list) {
    const mins = Math.max(1, a.triggerConfig.minutes ?? 60);
    const cut = new Date(now.getTime() - mins * 60_000);
    // Only recent situations, so turning a rule on doesn't flood people about old leads.
    const floor = new Date(cut.getTime() - 3 * 86_400_000);
    const due =
      a.trigger === "lead_untouched"
        ? await db
            .select({ id: leads.id, key: leads.assignedAt })
            .from(leads)
            .innerJoin(statuses, eq(statuses.key, leads.statusKey))
            .where(and(eq(statuses.isClosed, false), isNotNull(leads.ownerId), isNull(leads.firstContactedAt), eq(leads.attempts, 0), lte(leads.assignedAt, cut), sql`${leads.assignedAt} > ${floor}`))
            .limit(200)
        : await db
            .select({ id: leads.id, key: leads.nextFollowUpAt })
            .from(leads)
            .innerJoin(statuses, eq(statuses.key, leads.statusKey))
            .where(and(eq(statuses.isClosed, false), lte(leads.nextFollowUpAt, cut), sql`${leads.nextFollowUpAt} > ${floor}`))
            .limit(200);
    for (const d of due) {
      const dedupeKey = `${a.trigger}:${d.key?.toISOString()}`;
      const claimed = await db
        .insert(automationRuns)
        .values({ automationId: a.id, leadId: d.id, status: "skipped", detail: "running", dedupeKey, createdAt: now })
        .onConflictDoNothing()
        .returning({ id: automationRuns.id });
      if (!claimed.length) continue;
      await runOne(db, a, d.id, cfg, now, 0, dedupeKey);
      n++;
    }
  }
  return n;
}

/** Lead fields a stage can require. */
export const REQUIRABLE: Record<string, string> = {
  email: "Email",
  course: "Course",
  university: "University",
  qualification: "Qualification",
  intake: "Admission session",
  city: "City",
  state: "State",
  campus: "Campus",
  parentName: "Parent or guardian name",
  parentPhone: "Parent or guardian phone",
  feeTotalPaise: "Course fee",
};

export function missingFields(lead: Lead, required: string[]): string[] {
  return required
    .filter((f) => {
      if (f.startsWith("custom:")) return !lead.custom?.[f.slice(7)];
      const v = (lead as Record<string, unknown>)[f];
      return v === null || v === undefined || v === "";
    })
    .map((f) => REQUIRABLE[f] ?? (f.startsWith("custom:") ? f.slice(7) : f));
}

/** Useful automations every new CRM starts with (switched on; edit or turn off any of them). */
export const DEFAULT_AUTOMATIONS: { name: string; trigger: AutomationTrigger; triggerConfig: { stageKey?: string; minutes?: number }; actions: AutomationAction[] }[] = [
  { name: "Interested: follow up within a day", trigger: "stage_changed", triggerConfig: { stageKey: "interested" }, actions: [{ type: "follow_up", inHours: 24, note: "Book the counselling session" }] },
  { name: "Application started: tell the admissions team", trigger: "stage_changed", triggerConfig: { stageKey: "application_started" }, actions: [{ type: "notify", to: "admissions", message: "{name} started an application ({course})" }] },
  {
    name: "Documents pending: create the checklist",
    trigger: "stage_changed",
    triggerConfig: { stageKey: "documents_pending" },
    actions: [{ type: "create_checklist" }, { type: "follow_up", inHours: 48, note: "Chase the missing documents" }],
  },
  { name: "All documents verified: tell the counsellor", trigger: "documents_complete", triggerConfig: {}, actions: [{ type: "notify", to: "owner", message: "All documents verified for {name}. Share the fee details." }] },
  { name: "Admitted: tell finance", trigger: "stage_changed", triggerConfig: { stageKey: "admitted" }, actions: [{ type: "notify", to: "finance", message: "{name} is admitted ({course}). Check the fees." }] },
  { name: "Follow-up a day overdue: tell the team leader", trigger: "follow_up_overdue", triggerConfig: { minutes: 1440 }, actions: [{ type: "notify", to: "supervisors", message: "{owner}'s follow-up with {name} is a day overdue" }] },
];
