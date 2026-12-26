"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { teamMembers, teams } from "@/db/schema";
import { setAvailability } from "@/lib/availability";
import { answerHelp, askForHelp } from "@/lib/help";
import { ActionError } from "@/lib/leadActions";
import { notify } from "@/lib/notify";
import { can } from "@/lib/permissions";
import { requireMember } from "@/lib/server/session";
import { audit, run, type ActionState } from "./common";

/** "On a break", "In a meeting" or back to "Available". */
export async function setAvailabilityAction(status: string): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const v = z.enum(["available", "break", "meeting"]).safeParse(status);
    if (!v.success) throw new ActionError("Pick a status");
    await setAvailability(db, me.id, v.data);
    revalidatePath("/team-today");
    return v.data === "available" ? "Welcome back" : v.data === "break" ? "On a break. Tap Available when you're back." : "In a meeting. Tap Available when you're back.";
  });
}

/** Ask the team leader (and admins) for help with a student. Recorded on the student. */
export async function escalateLeadAction(input: { leadId: string; kind: string; note: string; urgent: boolean }): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const v = z.object({ leadId: z.string().uuid(), kind: z.string().max(60), note: z.string().max(500), urgent: z.boolean() }).safeParse(input);
    if (!v.success) throw new ActionError("Check the request");
    const r = await askForHelp(db, me, v.data);
    revalidatePath(`/leads/${v.data.leadId}`);
    revalidatePath("/help");
    return r.urgent ? "Sent as urgent. The student is marked high priority." : "Sent to your team leader.";
  });
}

/** A team leader or admin updates a help request, optionally with a reply. */
export async function answerHelpAction(input: { id: string; status: string; response: string }): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const v = z
      .object({ id: z.string().uuid(), status: z.enum(["pending", "acknowledged", "in_progress", "resolved"]), response: z.string().max(1000) })
      .safeParse(input);
    if (!v.success) throw new ActionError("Check the reply");
    await answerHelp(db, me, v.data.id, v.data.status, v.data.response);
    revalidatePath("/help");
    return "Updated. They've been notified.";
  });
}

/** A message to everyone (admins) or to one team (its leader or admins). Arrives as a notification. */
export async function announceAction(input: { teamId: string; title: string; body: string }): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const v = z.object({ teamId: z.string().max(40), title: z.string().trim().min(3).max(120), body: z.string().trim().max(1000) }).safeParse(input);
    if (!v.success) throw new ActionError("Write a title of at least 3 characters");
    const all = can(me, "settings.manage") || can(me, "team.manage");
    let ids: string[];
    if (!v.data.teamId) {
      if (!all) throw new ActionError("Only admins can message everyone. Pick your team.");
      ids = (await db.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.active, true), ne(teamMembers.role, "partner"), isNull(teamMembers.deletedAt)))).map((r) => r.id);
    } else {
      if (!/^[0-9a-f-]{36}$/i.test(v.data.teamId)) throw new ActionError("Pick a team");
      const [t] = await db.select().from(teams).where(eq(teams.id, v.data.teamId));
      if (!t) throw new ActionError("Pick a team");
      if (!all && t.leaderId !== me.id) throw new ActionError("You can message only the team you lead");
      ids = (await db.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.teamId, t.id), eq(teamMembers.active, true), isNull(teamMembers.deletedAt)))).map((r) => r.id);
    }
    ids = ids.filter((id) => id !== me.id);
    if (!ids.length) throw new ActionError("No one to send it to");
    await notify(db, ids, { type: "announcement", title: v.data.title, body: `${v.data.body ? `${v.data.body} ` : ""}(from ${me.name})` });
    await audit(db, me, "announcement", "team", v.data.teamId || null, { title: v.data.title, count: ids.length });
    return `Sent to ${ids.length} ${ids.length === 1 ? "person" : "people"}`;
  });
}
