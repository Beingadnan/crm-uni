"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db";
import { activities, auditLog, leads, outcomeEnum, sourceEnum, statuses, teamMembers } from "@/db/schema";
import { seesPhone } from "@/lib/sourceAccess";
import { fromLocalInput, snoozeTime } from "@/lib/format";
import { intakeLead } from "@/lib/intake";
import {
  leadScope,
  ActionError,
  addNote,
  bulkStage,
  changeStage,
  closeReasonFor,
  deleteLeads,
  nextLeadFor,
  getLeadFor,
  logCall,
  assertNotDoubleSave,
  planTeamAssign,
  logWhatsApp,
  reassign,
  setFollowUp,
} from "@/lib/leadActions";
import { can } from "@/lib/permissions";
import { normalizeEmail, normalizePhone } from "@/lib/phone";
import { requireMember } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";
import { audit, run, str, type ActionState } from "./common";

const uuid = (v: string) => z.uuid().safeParse(v).success;

function touched(leadId?: string) {
  if (leadId) revalidatePath(`/leads/${leadId}`);
  revalidatePath("/today");
}

/** Stages that ask why a lead closed need the reason before anything moves. */
async function needReason(db: DB, key: string, reason: string | null | undefined) {
  const [st] = await db.select().from(statuses).where(eq(statuses.key, key));
  if (st) closeReasonFor(st, reason, await getSettings(db));
}

export async function logCallAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const outcome = z.enum(outcomeEnum.enumValues).safeParse(str(f, "outcome"));
    if (!outcome.success) throw new ActionError("Pick how the call went");
    const leadId = str(f, "leadId");
    const priority = z.enum(["urgent", "high", "medium", "low"]).safeParse(str(f, "priority"));
    const mins = Number(str(f, "durationMin"));
    await assertNotDoubleSave(db, me, leadId, outcome.data, str(f, "note"));
    const r = await logCall(
      db,
      me,
      {
        leadId,
        outcome: outcome.data,
        statusKey: str(f, "statusKey") || null,
        followUpAt: fromLocalInput(str(f, "followUpAt")),
        priority: priority.success ? priority.data : null,
        note: str(f, "note") || null,
        durationSec: Number.isFinite(mins) && mins > 0 ? Math.min(600, mins) * 60 : null,
        closeReason: str(f, "closeReason") || null,
        interest: str(f, "interest") || null,
        nextAction: str(f, "nextAction") || null,
      },
      await getSettings(db),
    );
    touched(leadId);
    return r.nextFollowUpAt ? "Call saved. The next follow-up is in your list." : "Call saved. This lead is now closed.";
  }).then(async (st) => (st?.ok ? { ...st, next: (await nextLeadFor(db, me.id, str(f, "leadId"))) ?? undefined } : st));
}

export async function stageAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const leadId = str(f, "leadId");
    await changeStage(db, me, leadId, str(f, "statusKey"), fromLocalInput(str(f, "followUpAt")), new Date(), { reason: str(f, "closeReason") || null });
    touched(leadId);
    revalidatePath("/pipeline");
    return "Stage changed";
  });
}

/** From the pipeline board: drag a card or use its menu. */
export async function moveStageAction(leadId: string, statusKey: string, reason?: string | null): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    await needReason(db, statusKey, reason);
    const n = await bulkStage(db, me, [leadId], statusKey, new Date(), reason);
    if (!n) throw new ActionError("You can't move this lead");
    revalidatePath("/pipeline");
    return "Moved";
  });
}

export async function followUpAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const leadId = str(f, "leadId");
    const at = fromLocalInput(str(f, "followUpAt"));
    if (!at) throw new ActionError("Pick a date and time");
    await setFollowUp(db, me, leadId, at, str(f, "note") || null, new Date(), { reason: str(f, "reason") || null, needReason: true });
    touched(leadId);
    revalidatePath("/follow-ups");
    return "Follow-up set";
  });
}

export async function noteAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const leadId = str(f, "leadId");
    await addNote(db, me, leadId, str(f, "note"));
    touched(leadId);
    return "Note added";
  });
}

export async function whatsappAction(leadId: string, text: string) {
  const { me, db } = await requireMember();
  try {
    await logWhatsApp(db, me, leadId, text);
    touched(leadId);
  } catch {
    /* the chat still opens */
  }
}

const editSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().max(200),
  city: z.string().max(80),
  state: z.string().max(80),
  course: z.string().max(120),
  university: z.string().max(120),
  language: z.string().max(40),
  qualification: z.string().max(120),
  intake: z.string().max(60),
  priority: z.enum(["urgent", "high", "medium", "low"]),
  campus: z.string().max(80),
  parentName: z.string().max(120),
  parentRelation: z.string().max(40),
});

export async function editLeadAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (!can(me, "leads.edit")) throw new ActionError("Your role can't edit leads");
    const leadId = str(f, "leadId");
    const lead = await getLeadFor(db, me, leadId);
    const v = editSchema.safeParse(
      Object.fromEntries(Object.keys(editSchema.shape).map((k) => [k, str(f, k)])),
    );
    if (!v.success) throw new ActionError("Check the fields");
    const email = v.data.email ? normalizeEmail(v.data.email) : null;
    if (v.data.email && !email) throw new ActionError("That email doesn't look right");
    // Only people who see numbers can change them (counsellors see them hidden and can't edit them).
    const phoneEdit = seesPhone(me);
    let phone = lead.phone;
    const newPhone = phoneEdit ? str(f, "phone") : "";
    if (newPhone && normalizePhone(newPhone) !== lead.phone) {
      phone = normalizePhone(newPhone);
      if (!phone) throw new ActionError("That mobile number doesn't look right");
      const [clash] = await db.select({ ref: leads.ref }).from(leads).where(eq(leads.phone, phone));
      if (clash) throw new ActionError(`That number already belongs to lead #${clash.ref}`);
    }
    const waRaw = phoneEdit ? str(f, "whatsapp") : "";
    const whatsapp = phoneEdit ? (waRaw ? normalizePhone(waRaw) : null) : lead.whatsapp;
    if (waRaw && !whatsapp) throw new ActionError("That WhatsApp number doesn't look right");
    const pRaw = phoneEdit ? str(f, "parentPhone") : "";
    const parentPhone = phoneEdit ? (pRaw ? normalizePhone(pRaw) : null) : lead.parentPhone;
    if (pRaw && !parentPhone) throw new ActionError("The parent's number doesn't look right");
    const cfg = await getSettings(db);
    const custom: Record<string, string> = { ...lead.custom };
    for (const cf of cfg.customFields) {
      const val = str(f, `custom_${cf.key}`).slice(0, 300);
      if (!val) {
        delete custom[cf.key];
        continue;
      }
      if (cf.type === "number" && !Number.isFinite(Number(val))) throw new ActionError(`${cf.label} must be a number`);
      if (cf.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(val)) throw new ActionError(`${cf.label} must be a date`);
      if (cf.type === "select" && !cf.options.includes(val)) throw new ActionError(`Pick ${cf.label} from the list`);
      custom[cf.key] = val;
    }
    const next = {
      campus: v.data.campus || null,
      parentName: v.data.parentName || null,
      parentRelation: v.data.parentRelation || null,
      parentPhone,
      name: v.data.name,
      email,
      phone,
      whatsapp: whatsapp && whatsapp !== phone ? whatsapp : null,
      city: v.data.city || null,
      state: v.data.state || null,
      course: v.data.course || null,
      university: v.data.university || null,
      language: v.data.language || null,
      qualification: v.data.qualification || null,
      intake: v.data.intake || null,
      priority: v.data.priority,
    };
    const changed = Object.entries(next).filter(([k, val]) => (lead as Record<string, unknown>)[k] !== val).map(([k]) => k);
    const customChanged = JSON.stringify(custom) !== JSON.stringify(lead.custom);
    if (customChanged) changed.push("custom fields");
    if (!changed.length) return "Nothing changed";
    await db.update(leads).set({ ...next, custom, updatedAt: new Date() }).where(eq(leads.id, lead.id));
    await db.insert(activities).values({
      leadId: lead.id,
      actorId: me.id,
      type: "edited",
      body: `Changed ${changed.join(", ")}`,
      meta: { before: Object.fromEntries(changed.map((k) => [k, (lead as Record<string, unknown>)[k]])) },
    });
    touched(leadId);
    return "Details saved";
  });
}

export async function addLeadAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  let go: string | null = null;
  const res = await run(async () => {
    if (!can(me, "leads.edit")) throw new ActionError("Your role can't add leads");
    // A student added by hand needs an email as well as a mobile number.
    if (!z.email().safeParse(str(f, "email")).success) throw new ActionError("Enter the student's email address");
    const source = z.enum(sourceEnum.enumValues).safeParse(str(f, "source"));
    const owner = str(f, "owner");
    const canAssign = can(me, "leads.assign");
    const r = await intakeLead(
      db,
      {
        name: str(f, "name"),
        phone: str(f, "phone"),
        whatsapp: str(f, "whatsapp"),
        email: str(f, "email"),
        city: str(f, "city"),
        state: str(f, "state"),
        course: str(f, "course"),
        university: str(f, "university"),
        qualification: str(f, "qualification"),
        intake: str(f, "intake"),
        sourceDetail: str(f, "sourceDetail"),
        notes: str(f, "notes"),
      },
      {
        source: source.success && !["meta", "google_ads", "import"].includes(source.data) ? source.data : "manual",
        cfg: await getSettings(db),
        actorId: me.id,
        // Without the right to assign, people keep the leads they add.
        ownerId: !canAssign ? me.id : owner === "me" ? me.id : owner && owner !== "auto" && uuid(owner) ? owner : null,
      },
    );
    if (r.result === "rejected") throw new ActionError(r.error);
    if (r.result === "already_received") throw new ActionError("Already saved");
    try {
      await getLeadFor(db, me, r.leadId);
      go = r.leadId;
    } catch {
      throw new ActionError("This number is already a lead with someone else. It is marked as an enquiry again and its counsellor has been told.");
    }
    return r.result === "repeat" ? "Already a lead: added as a new enquiry" : "Lead added";
  });
  if (go) redirect(`/leads/${go}`);
  return res;
}

const ids = (f: FormData) => f.getAll("leadId").map(String).filter(uuid).slice(0, 500);

export async function reassignAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const list = ids(f);
    const to = str(f, "to");
    if (!list.length) throw new ActionError("Tick at least one lead");
    if (!to) throw new ActionError("Pick who gets them");
    const why = str(f, "reason").trim().slice(0, 200) || null;
    if (to.startsWith("team:")) {
      // A whole team: spread by workload, never to inactive people or people not taking leads.
      const teamId = to.slice(5);
      if (!/^[0-9a-f-]{36}$/i.test(teamId)) throw new ActionError("Pick a team");
      const { plan, people } = await planTeamAssign(db, me, list, teamId);
      if (!people.length) throw new ActionError("No one in that team can take leads right now");
      let moved = 0;
      const cfg = await getSettings(db);
      for (const [pid, leadsFor] of plan) if (leadsFor.length) moved += await reassign(db, me, leadsFor, pid, cfg, new Date(), why ?? "Given to the team");
      await audit(db, me, "reassign_team", "lead", null, { ids: list, team: teamId, moved });
      revalidatePath("/leads");
      return `${moved} lead${moved === 1 ? "" : "s"} shared across ${people.filter((p) => p.gets).length} people`;
    }
    const n = await reassign(db, me, list, to === "auto" ? "auto" : to, await getSettings(db), new Date(), why);
    await audit(db, me, "reassign", "lead", null, { ids: list, to, moved: n });
    revalidatePath("/leads");
    list.forEach((id) => revalidatePath(`/leads/${id}`));
    return `${n} lead${n === 1 ? "" : "s"} moved`;
  });
}

/** What a team assignment would do, before it is done. */
export async function previewTeamAssignAction(leadIds: string[], teamId: string) {
  const { me, db } = await requireMember();
  if (!Array.isArray(leadIds) || !leadIds.every((x) => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)) || !/^[0-9a-f-]{36}$/i.test(teamId)) return { error: "Pick leads and a team" };
  try {
    const r = await planTeamAssign(db, me, leadIds.slice(0, 500), teamId);
    return { people: r.people.map((p) => ({ name: p.name, open: p.open, gets: p.gets })), excluded: r.excluded };
  } catch (e) {
    return { error: e instanceof ActionError ? e.message : "Could not plan it" };
  }
}

export async function bulkStageAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const list = ids(f);
    const key = str(f, "statusKey");
    if (!list.length) throw new ActionError("Tick at least one lead");
    const [st] = await db.select().from(statuses).where(eq(statuses.key, key));
    if (!st) throw new ActionError("Pick a stage");
    const reason = str(f, "closeReason") || null;
    await needReason(db, key, reason);
    const n = await bulkStage(db, me, list, key, new Date(), reason);
    await audit(db, me, "bulk_stage", "lead", null, { ids: list, to: key, changed: n });
    revalidatePath("/leads");
    return `${n} lead${n === 1 ? "" : "s"} moved to ${st.label}`;
  });
}

export async function bulkPriorityAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (!can(me, "leads.edit")) throw new ActionError("Your role can't edit leads");
    const list = ids(f);
    const p = z.enum(["urgent", "high", "medium", "low"]).safeParse(str(f, "priority"));
    if (!list.length) throw new ActionError("Tick at least one lead");
    if (!p.success) throw new ActionError("Pick a priority");
    const scope = await leadScope(db, me);
    const done = await db
      .update(leads)
      .set({ priority: p.data, updatedAt: new Date() })
      .where(scope ? and(inArray(leads.id, list), scope) : inArray(leads.id, list))
      .returning({ id: leads.id });
    await audit(db, me, "bulk_priority", "lead", null, { ids: done.map((d) => d.id), to: p.data });
    revalidatePath("/leads");
    return `${done.length} lead${done.length === 1 ? "" : "s"} set to ${p.data} priority`;
  });
}

export async function deleteLeadsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const list = ids(f);
    if (!list.length) throw new ActionError("Tick at least one lead");
    if (str(f, "confirm") !== "DELETE") throw new ActionError('Type DELETE to confirm');
    const gone = await deleteLeads(db, me, list);
    await audit(db, me, "delete", "lead", null, { leads: gone });
    revalidatePath("/leads");
    return `${gone.length} lead${gone.length === 1 ? "" : "s"} deleted`;
  });
}

export async function teamOptions() {
  const { me, db } = await requireMember();
  if (!can(me, "leads.assign")) return [];
  return db.select({ id: teamMembers.id, name: teamMembers.name }).from(teamMembers).where(and(eq(teamMembers.active, true), ne(teamMembers.role, "partner")));
}

/** Tags come only from the admin's list; a lead keeps at most 10. */
function cleanTags(raw: string[], allowed: string[]) {
  const ok = new Set(allowed);
  return [...new Set(raw.map((t) => t.trim()).filter((t) => ok.has(t)))].slice(0, 10);
}

export async function setTagsAction(leadId: string, tags: string[]): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (!Array.isArray(tags) || tags.some((t) => typeof t !== "string")) throw new ActionError("Pick tags from the list");
    if (!can(me, "leads.edit")) throw new ActionError("Your role can't edit leads");
    const lead = await getLeadFor(db, me, leadId);
    const next = cleanTags(tags, (await getSettings(db)).tags);
    const now = new Date();
    await db.update(leads).set({ tags: next, updatedAt: now }).where(eq(leads.id, lead.id));
    const added = next.filter((t) => !lead.tags.includes(t));
    const removed = lead.tags.filter((t) => !next.includes(t));
    if (added.length || removed.length) {
      await db.insert(activities).values({
        leadId: lead.id,
        actorId: me.id,
        type: "edited",
        body: [added.length ? `Tagged ${added.join(", ")}` : null, removed.length ? `Removed ${removed.join(", ")}` : null].filter(Boolean).join("; "),
        meta: { tags: next },
        createdAt: now,
      });
    }
    touched(lead.id);
    return "Tags saved";
  });
}

export async function bulkTagAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (!can(me, "leads.edit")) throw new ActionError("Your role can't edit leads");
    const list = ids(f);
    if (!list.length) throw new ActionError("Tick at least one lead");
    const [tag] = cleanTags([str(f, "tag")], (await getSettings(db)).tags);
    if (!tag) throw new ActionError("Pick a tag");
    const remove = str(f, "mode") === "remove";
    const scope = await leadScope(db, me);
    const where = scope ? and(inArray(leads.id, list), scope) : inArray(leads.id, list);
    const done = await db
      .update(leads)
      .set({
        tags: remove ? sql`array_remove(${leads.tags}, ${tag})` : sql`case when ${tag} = any(${leads.tags}) or cardinality(${leads.tags}) >= 10 then ${leads.tags} else array_append(${leads.tags}, ${tag}) end`,
        updatedAt: new Date(),
      })
      .where(where)
      .returning({ id: leads.id });
    await audit(db, me, remove ? "bulk_untag" : "bulk_tag", "lead", null, { ids: done.map((d) => d.id), tag });
    revalidatePath("/leads");
    return `${remove ? "Removed" : "Added"} "${tag}" ${remove ? "from" : "to"} ${done.length} lead${done.length === 1 ? "" : "s"}`;
  });
}

/** One-tap follow-up moves from the follow-ups list. */
export async function snoozeAction(leadId: string, preset: "2h" | "tomorrow" | "week"): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const p = z.enum(["2h", "tomorrow", "week"]).safeParse(preset);
    if (!p.success) throw new ActionError("Pick when");
    const at = snoozeTime(p.data, new Date());
    await setFollowUp(db, me, leadId, at, null, new Date(), { reason: "Quick move (Later button)" });
    touched(leadId);
    revalidatePath("/follow-ups");
    return `Moved to ${at.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", hour: "numeric", minute: "2-digit" })}`;
  });
}

/** One tap from a card: the student didn't pick up. The cadence sets the next try. */
export async function noAnswerAction(leadId: string): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (typeof leadId !== "string" || !/^[0-9a-f-]{36}$/i.test(leadId)) throw new ActionError("Unknown lead");
    const r = await logCall(db, me, { leadId, outcome: "not_answered", note: "Rang, no answer (quick button)" }, await getSettings(db));
    touched(leadId);
    revalidatePath("/follow-ups");
    revalidatePath("/today");
    if (!r.nextFollowUpAt) return "Saved. No answer after the last try, so the lead is closed.";
    return `Saved. Next try ${r.nextFollowUpAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", hour: "numeric", minute: "2-digit" })}`;
  });
}


/**
 * One student's full number for someone who sees numbers hidden: only for a student they can see
 * and work on, at most 120 a hour, and every reveal is in the audit log.
 */
export async function revealPhoneAction(leadId: string, which: "phone" | "whatsapp"): Promise<{ phone?: string; error?: string }> {
  const { me, db } = await requireMember();
  try {
    if (!/^[0-9a-f-]{36}$/i.test(leadId)) throw new ActionError("Unknown student");
    const lead = await getLeadFor(db, me, leadId);
    if (!seesPhone(me)) {
      if (!can(me, "leads.edit")) throw new ActionError("Your role can't call students");
      const [{ n }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(auditLog)
        .where(and(eq(auditLog.actorId, me.id), eq(auditLog.action, "lead.phone_revealed"), gte(auditLog.createdAt, new Date(Date.now() - 3_600_000))));
      if (n >= 120) throw new ActionError("Too many numbers opened this hour. Ask your team leader.");
      await audit(db, me, "lead.phone_revealed", "lead", lead.id, { which });
    }
    const phone = which === "whatsapp" ? (lead.whatsapp ?? lead.phone) : lead.phone;
    if (!phone) throw new ActionError("No number saved for this student");
    return { phone };
  } catch (e) {
    if (e instanceof ActionError) return { error: e.message };
    throw e;
  }
}
