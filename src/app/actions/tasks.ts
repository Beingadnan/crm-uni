"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ActionError } from "@/lib/leadActions";
import { requireMember } from "@/lib/server/session";
import { addTaskComment, createTask, createTeamTask, editTask, setTaskStatus, TASK_CATEGORIES } from "@/lib/tasks";
import { audit, run, type ActionState } from "./common";

const schema = z.object({
  title: z.string().max(160),
  note: z.string().max(1000).optional(),
  leadId: z.string().uuid().nullable().optional(),
  assigneeId: z.string().uuid().optional(),
  teamId: z.string().uuid().optional(),
  dueAt: z.string().max(40),
  priority: z.enum(["urgent", "high", "medium", "low"]).optional(),
  category: z.enum(TASK_CATEGORIES).nullable().optional(),
  recurrence: z.enum(["daily", "weekly", "monthly"]).nullable().optional(),
});
const uuidRe = /^[0-9a-f-]{36}$/i;

export async function createTaskAction(input: unknown): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const v = schema.safeParse(input);
    if (!v.success) throw new ActionError("Check the task details");
    const { teamId, assigneeId, ...rest } = v.data;
    if (teamId) {
      const list = await createTeamTask(db, me, teamId, { ...rest, dueAt: new Date(rest.dueAt) });
      await audit(db, me, "task.create_team", "task", null, { team: teamId, count: list.length, title: rest.title });
      revalidatePath("/tasks");
      return `Task given to ${list.length} people`;
    }
    if (!assigneeId) throw new ActionError("Pick who it is for");
    const t = await createTask(db, me, { ...rest, assigneeId, dueAt: new Date(rest.dueAt) });
    if (t.assigneeId !== me.id) await audit(db, me, "task.create", "task", t.id, { assignee: t.assigneeId, title: t.title });
    revalidatePath("/tasks");
    revalidatePath("/today");
    if (t.leadId) revalidatePath(`/leads/${t.leadId}`);
    return t.assigneeId === me.id ? "Task added" : "Task given";
  });
}

export async function setTaskStatusAction(id: string, status: string, why?: string): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (typeof id !== "string" || !uuidRe.test(id)) throw new ActionError("Task not found");
    const s = z.enum(["open", "in_progress", "done", "cancelled", "waiting", "blocked"]).safeParse(status);
    if (!s.success) throw new ActionError("Unknown status");
    await setTaskStatus(db, me, id, s.data, new Date(), typeof why === "string" ? why : null);
    revalidatePath("/tasks");
    revalidatePath("/today");
    return s.data === "done" ? "Done" : s.data === "cancelled" ? "Task cancelled" : s.data === "in_progress" ? "Marked in progress" : s.data === "blocked" ? "Marked blocked" : s.data === "waiting" ? "Marked waiting" : "Task reopened";
  });
}

const editSchema = z.object({
  title: z.string().max(160).optional(),
  note: z.string().max(1000).nullable().optional(),
  dueAt: z.string().max(40).optional(),
  priority: z.enum(["urgent", "high", "medium", "low"]).optional(),
  assigneeId: z.string().uuid().optional(),
  category: z.enum(TASK_CATEGORIES).nullable().optional(),
});

export async function editTaskAction(id: string, input: unknown): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (typeof id !== "string" || !uuidRe.test(id)) throw new ActionError("Task not found");
    const v = editSchema.safeParse(input);
    if (!v.success) throw new ActionError("Check the task details");
    const t = await editTask(db, me, id, { ...v.data, dueAt: v.data.dueAt ? new Date(v.data.dueAt) : undefined });
    await audit(db, me, "task.edit", "task", t.id, v.data);
    revalidatePath("/tasks");
    revalidatePath("/today");
    return "Task updated";
  });
}

export async function commentTaskAction(id: string, body: string): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (typeof id !== "string" || !uuidRe.test(id) || typeof body !== "string") throw new ActionError("Task not found");
    await addTaskComment(db, me, id, body);
    revalidatePath("/tasks");
    return "Comment added";
  });
}
