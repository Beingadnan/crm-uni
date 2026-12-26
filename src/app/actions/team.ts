"use server";

import { ANNOUNCE_PRIORITY, archiveAnnouncement, createAnnouncement, editAnnouncement, remindUnread } from "@/lib/announcements";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { setAvailability } from "@/lib/availability";
import { answerHelp, askForHelp } from "@/lib/help";
import { ActionError } from "@/lib/leadActions";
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
export async function announceAction(input: { teamId: string; title: string; body: string; priority?: string; expiresAt?: string; id?: string }): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const v = z
      .object({
        id: z.string().uuid().optional(),
        teamId: z.string().max(40),
        title: z.string().trim().min(3).max(120),
        body: z.string().trim().max(1000),
        priority: z.enum(ANNOUNCE_PRIORITY).default("normal"),
        expiresAt: z.string().max(40).optional(),
      })
      .safeParse(input);
    if (!v.success) throw new ActionError("Write a title of at least 3 characters");
    if (v.data.teamId && !/^[0-9a-f-]{36}$/i.test(v.data.teamId)) throw new ActionError("Pick a team");
    const expiresAt = v.data.expiresAt ? new Date(v.data.expiresAt) : null;
    if (expiresAt && Number.isNaN(expiresAt.getTime())) throw new ActionError("Check the end date");
    if (v.data.id) {
      await editAnnouncement(db, me, v.data.id, { title: v.data.title, body: v.data.body, priority: v.data.priority, expiresAt });
      await audit(db, me, "announcement.edit", "announcement", v.data.id, { title: v.data.title });
      revalidatePath("/announcements");
      return "Announcement updated";
    }
    const row = await createAnnouncement(db, me, { teamId: v.data.teamId || null, title: v.data.title, body: v.data.body, priority: v.data.priority, expiresAt });
    await audit(db, me, "announcement", "team", v.data.teamId || null, { title: v.data.title, count: row.recipients, id: row.id });
    revalidatePath("/announcements");
    return `Sent to ${row.recipients} ${row.recipients === 1 ? "person" : "people"}`;
  });
}

export async function announcementOpAction(id: string, op: "archive" | "remind"): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new ActionError("Announcement not found");
    if (op === "archive") {
      await archiveAnnouncement(db, me, id);
      await audit(db, me, "announcement.archive", "announcement", id, {});
      revalidatePath("/announcements");
      return "Archived";
    }
    if (op === "remind") {
      const n = await remindUnread(db, me, id);
      await audit(db, me, "announcement.remind", "announcement", id, { count: n });
      revalidatePath("/announcements");
      return `Reminder sent to ${n} ${n === 1 ? "person" : "people"}`;
    }
    throw new ActionError("Unknown action");
  });
}
