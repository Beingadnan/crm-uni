import { eq } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { activities, helpRequests, leads, teamMembers, type HelpRequest } from "../db/schema.ts";
import { HELP_KINDS } from "./defaults.ts";
import { ActionError, getLeadFor, visibleOwners } from "./leadActions.ts";
import { notify, supervisorsOf } from "./notify.ts";
import { can, type Actor } from "./permissions.ts";

export const HELP_STATUS_LABEL: Record<HelpRequest["status"], string> = {
  pending: "Pending",
  acknowledged: "Seen",
  in_progress: "In progress",
  resolved: "Resolved",
};

/** A counsellor asks for help with a student. Goes to their team leader, branch manager and admins. */
export async function askForHelp(db: DB, a: Actor, input: { leadId: string; kind: string; note: string; urgent: boolean }, now = new Date()) {
  const kind = (HELP_KINDS as readonly string[]).includes(input.kind) ? input.kind : null;
  if (!kind) throw new ActionError("Pick what you need help with");
  const note = input.note.trim().slice(0, 500);
  if (note.length < 5) throw new ActionError("Say what help you need");
  const lead = await getLeadFor(db, a, input.leadId);
  const [me] = await db.select().from(teamMembers).where(eq(teamMembers.id, a.id));
  const to = (await supervisorsOf(db, me)).filter((id) => id !== a.id);
  if (!to.length) throw new ActionError("No team leader or admin to send this to");
  const [r] = await db
    .insert(helpRequests)
    .values({ leadId: lead.id, requesterId: a.id, kind, urgent: input.urgent, note, createdAt: now })
    .returning();
  await db.insert(activities).values({ leadId: lead.id, actorId: a.id, type: "note", body: `Asked for help (${kind.toLowerCase()}): ${note}`, meta: { helpId: r.id }, createdAt: now });
  await db
    .update(leads)
    .set({ lastActivityAt: now, updatedAt: now, ...(input.urgent ? { priority: "high" as const } : {}) })
    .where(eq(leads.id, lead.id));
  await notify(db, to, { type: "escalation", leadId: lead.id, title: `${input.urgent ? "Urgent: " : ""}${a.name} needs help with ${lead.name}`, body: `${kind}. ${note}` }, now);
  return r;
}

/** Managers may answer requests from the people they look after; people see only their own. */
export async function canAnswer(db: DB, a: Actor, r: Pick<HelpRequest, "requesterId">) {
  if (r.requesterId === a.id) return false;
  if (!can(a, "leads.assign") && !can(a, "team.manage")) return false;
  const owners = await visibleOwners(db, a);
  return owners === "all" || owners.includes(r.requesterId);
}

export async function answerHelp(db: DB, a: Actor, id: string, status: HelpRequest["status"], response: string | null, now = new Date()) {
  const [r] = await db.select().from(helpRequests).where(eq(helpRequests.id, id));
  if (!r) throw new ActionError("Request not found");
  if (!(await canAnswer(db, a, r))) throw new ActionError("You can answer only your team's requests");
  const text = response?.trim().slice(0, 1000) || null;
  await db
    .update(helpRequests)
    // Each reply is appended, so the whole conversation stays readable.
    .set({ status, ...(text ? { response: r.response ? `${r.response}\n${a.name}: ${text}` : `${a.name}: ${text}` } : {}), respondedBy: a.id, respondedAt: now })
    .where(eq(helpRequests.id, r.id));
  if (r.leadId && text) {
    await db.insert(activities).values({ leadId: r.leadId, actorId: a.id, type: "note", body: `Help reply: ${text}`, meta: { helpId: r.id }, createdAt: now });
  }
  const what = status === "resolved" ? "resolved" : status === "in_progress" ? "is working on" : status === "pending" ? "reopened" : "has seen";
  await notify(db, [r.requesterId], { type: "escalation", leadId: r.leadId, title: `${a.name} ${what} your help request`, body: text }, now);
}
