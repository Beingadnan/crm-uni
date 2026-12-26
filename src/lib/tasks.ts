import { and, asc, eq, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { activities, leads, taskComments, tasks, teamMembers, type Task } from "../db/schema.ts";
import { ActionError, getLeadFor, visibleOwners } from "./leadActions.ts";
import { notify, supervisorsOf } from "./notify.ts";
import { can, type Actor } from "./permissions.ts";

export type TaskInput = {
  title: string;
  note?: string | null;
  leadId?: string | null;
  assigneeId: string;
  dueAt: Date;
  priority?: "urgent" | "high" | "medium" | "low";
  category?: string | null;
  recurrence?: "daily" | "weekly" | "monthly" | null;
};
import { ACTIVE_TASK, TASK_CATEGORIES, TASK_STATUS_LABEL, type TaskStatus } from "./taskMeta.ts";
export { ACTIVE_TASK, TASK_CATEGORIES, TASK_STATUS_LABEL, type TaskStatus };

/** Who this person may give tasks to: themselves, plus the people they manage if they can assign leads. */
export async function canAssignTo(db: DB, a: Actor, assigneeId: string) {
  if (assigneeId === a.id) return true;
  if (!can(a, "leads.assign")) return false;
  const owners = await visibleOwners(db, a);
  return owners === "all" || owners.includes(assigneeId);
}

export async function createTask(db: DB, a: Actor, input: TaskInput, now = new Date()) {
  const title = input.title.trim().slice(0, 160);
  if (title.length < 3) throw new ActionError("Write what needs doing");
  if (Number.isNaN(input.dueAt.getTime())) throw new ActionError("Pick when it is due");
  if (input.dueAt.getTime() < now.getTime() - 5 * 60_000) throw new ActionError("Pick a due time that is not in the past");
  const [who] = await db.select().from(teamMembers).where(and(eq(teamMembers.id, input.assigneeId), isNull(teamMembers.deletedAt)));
  if (!who || !who.active || who.role === "partner") throw new ActionError("Pick an active employee");
  if (!(await canAssignTo(db, a, who.id))) throw new ActionError("You can give tasks only to yourself and the people you manage");
  const lead = input.leadId ? await getLeadFor(db, a, input.leadId) : null;
  const category = input.category && (TASK_CATEGORIES as readonly string[]).includes(input.category) ? input.category : null;
  const recurrence = input.recurrence ?? null;
  const [t] = await db
    .insert(tasks)
    .values({
      title,
      note: input.note?.trim().slice(0, 1000) || null,
      leadId: lead?.id ?? null,
      assigneeId: who.id,
      createdBy: a.id,
      priority: input.priority ?? "medium",
      dueAt: input.dueAt,
      category,
      recurrence,
      seriesId: recurrence ? crypto.randomUUID() : null,
      createdAt: now,
    })
    .returning();
  if (who.id !== a.id) {
    await notify(db, [who.id], { type: "task", leadId: lead?.id ?? null, title: `New task from ${a.name}: ${title}`, body: lead ? `About ${lead.name}` : null }, now);
  }
  return t;
}

/** One task for each active person in a team this person manages (team leader or owner). */
export async function createTeamTask(db: DB, a: Actor, teamId: string, input: Omit<TaskInput, "assigneeId">, now = new Date()) {
  if (!can(a, "leads.assign")) throw new ActionError("Your role can't give tasks to a team");
  const members = await db
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.active, true), isNull(teamMembers.deletedAt), sql`${teamMembers.role} <> 'partner'`));
  const owners = await visibleOwners(db, a);
  const allowed = members.filter((m) => m.id !== a.id && (owners === "all" || owners.includes(m.id)));
  if (!allowed.length) throw new ActionError("No one in that team you can give tasks to");
  const out: Task[] = [];
  for (const m of allowed) out.push(await createTask(db, a, { ...input, assigneeId: m.id }, now));
  return out;
}

/** The assignee, the person who gave it, or a manager of the assignee may change a task. */
async function editableTask(db: DB, a: Actor, id: string): Promise<Task> {
  const [t] = await db.select().from(tasks).where(eq(tasks.id, id));
  if (!t) throw new ActionError("Task not found");
  if (t.assigneeId === a.id || t.createdBy === a.id) return t;
  const owners = await visibleOwners(db, a);
  if (can(a, "leads.assign") && (owners === "all" || owners.includes(t.assigneeId))) return t;
  throw new ActionError("This isn't your task");
}

export async function setTaskStatus(db: DB, a: Actor, id: string, status: TaskStatus, now = new Date(), blocker: string | null = null) {
  const t = await editableTask(db, a, id);
  if (t.status === status && !blocker) return t;
  if (status === "cancelled" && t.assigneeId === a.id && t.createdBy !== a.id && !can(a, "leads.assign")) throw new ActionError("Only the person who gave the task can cancel it");
  const why = blocker?.trim().slice(0, 300) || null;
  if ((status === "blocked" || status === "waiting") && !why) throw new ActionError(status === "blocked" ? "Say what is blocking it" : "Say who or what you are waiting for");
  const [u] = await db
    .update(tasks)
    .set({ status, doneAt: status === "done" ? now : null, doneBy: status === "done" ? a.id : null, blocker: status === "blocked" || status === "waiting" ? why : null })
    .where(eq(tasks.id, t.id))
    .returning();
  await db.insert(taskComments).values({ taskId: t.id, authorId: a.id, body: `${TASK_STATUS_LABEL[status]}${why ? `: ${why}` : ""}`, createdAt: now });
  if (status === "blocked") {
    const [lead] = await db.select({ ownerId: teamMembers.id }).from(teamMembers).where(eq(teamMembers.id, t.assigneeId));
    const sup = t.createdBy && t.createdBy !== a.id ? [t.createdBy] : [];
    if (lead && sup.length) await notify(db, sup, { type: "task", leadId: t.leadId, title: `Blocked: ${t.title}`, body: `${a.name}: ${why}` }, now);
  }
  // A repeating task makes its next copy once, even if "done" is pressed twice.
  if (status === "done" && t.recurrence && t.seriesId) {
    const step = t.recurrence === "daily" ? 1 : t.recurrence === "weekly" ? 7 : 0;
    const next = new Date(t.dueAt);
    if (step) next.setTime(next.getTime() + step * 86_400_000);
    else next.setUTCMonth(next.getUTCMonth() + 1);
    while (next.getTime() < now.getTime()) next.setTime(next.getTime() + (step || 30) * 86_400_000);
    await db
      .insert(tasks)
      .values({ title: t.title, note: t.note, category: t.category, recurrence: t.recurrence, seriesId: t.seriesId, leadId: t.leadId, assigneeId: t.assigneeId, createdBy: t.createdBy, priority: t.priority, dueAt: next, createdAt: now })
      .onConflictDoNothing();
  }
  if (status === "done") {
    if (t.leadId) {
      await db.insert(activities).values({ leadId: t.leadId, actorId: a.id, type: "note", body: `Task done: ${t.title}`, meta: { taskId: t.id }, createdAt: now });
      await db.update(leads).set({ lastActivityAt: now }).where(eq(leads.id, t.leadId));
    }
    if (t.createdBy && t.createdBy !== a.id) await notify(db, [t.createdBy], { type: "task", leadId: t.leadId, title: `${a.name} finished: ${t.title}` }, now);
  }
  return u;
}

/** Change a task's details: the person who gave it or a manager. Assignees can only add comments. */
export async function editTask(
  db: DB,
  a: Actor,
  id: string,
  patch: { title?: string; note?: string | null; dueAt?: Date; priority?: "urgent" | "high" | "medium" | "low"; assigneeId?: string; category?: string | null },
  now = new Date(),
) {
  const t = await editableTask(db, a, id);
  if (t.createdBy !== a.id && !can(a, "leads.assign")) throw new ActionError("Only the person who gave the task can change it. Add a comment to ask for a new date.");
  const set: Partial<Task> = {};
  const changes: string[] = [];
  if (patch.title && patch.title.trim().length >= 3 && patch.title.trim() !== t.title) {
    set.title = patch.title.trim().slice(0, 160);
    changes.push("title");
  }
  if (patch.note !== undefined && (patch.note?.trim() || null) !== t.note) {
    set.note = patch.note?.trim().slice(0, 1000) || null;
    changes.push("note");
  }
  if (patch.dueAt && !Number.isNaN(patch.dueAt.getTime()) && patch.dueAt.getTime() !== t.dueAt.getTime()) {
    set.dueAt = patch.dueAt;
    set.remindedAt = null;
    changes.push(`due ${patch.dueAt.toISOString()}`);
  }
  if (patch.priority && patch.priority !== t.priority) {
    set.priority = patch.priority;
    changes.push(`priority ${patch.priority}`);
  }
  if (patch.category !== undefined && patch.category !== t.category) {
    set.category = patch.category && (TASK_CATEGORIES as readonly string[]).includes(patch.category) ? patch.category : null;
    changes.push("category");
  }
  if (patch.assigneeId && patch.assigneeId !== t.assigneeId) {
    const [who] = await db.select().from(teamMembers).where(and(eq(teamMembers.id, patch.assigneeId), isNull(teamMembers.deletedAt)));
    if (!who || !who.active || who.role === "partner") throw new ActionError("Pick an active employee");
    if (!(await canAssignTo(db, a, who.id))) throw new ActionError("You can give tasks only to yourself and the people you manage");
    set.assigneeId = who.id;
    changes.push(`given to ${who.name}`);
  }
  if (!changes.length) return t;
  const [u] = await db.update(tasks).set(set).where(eq(tasks.id, t.id)).returning();
  await db.insert(taskComments).values({ taskId: t.id, authorId: a.id, body: `Changed: ${changes.join(", ")}`, createdAt: now });
  const tell = u.assigneeId !== a.id ? [u.assigneeId] : [];
  if (tell.length) await notify(db, tell, { type: "task", leadId: u.leadId, title: set.assigneeId ? `New task from ${a.name}: ${u.title}` : `Task changed: ${u.title}`, body: changes.join(", ") }, now);
  return u;
}

export async function addTaskComment(db: DB, a: Actor, id: string, body: string, now = new Date()) {
  const t = await editableTask(db, a, id);
  const text = body.trim().slice(0, 1000);
  if (!text) throw new ActionError("Write a comment");
  await db.insert(taskComments).values({ taskId: t.id, authorId: a.id, body: text, createdAt: now });
  const tell = [...new Set([t.assigneeId, t.createdBy].filter((x): x is string => !!x && x !== a.id))];
  if (tell.length) await notify(db, tell, { type: "task", leadId: t.leadId, title: `${a.name} commented: ${t.title}`, body: text.slice(0, 140) }, now);
}

/** Reminds assignees 15 minutes before a task is due, once. Run from the tick. */
export async function remindTasks(db: DB, now = new Date()) {
  const due = await db
    .select({ t: tasks, lead: leads.name })
    .from(tasks)
    .leftJoin(leads, eq(leads.id, tasks.leadId))
    .where(and(inArray(tasks.status, ACTIVE_TASK), isNull(tasks.remindedAt), lte(tasks.dueAt, new Date(now.getTime() + 15 * 60_000)), gte(tasks.dueAt, new Date(now.getTime() - 24 * 3_600_000))));
  for (const { t, lead } of due) {
    const [claimed] = await db.update(tasks).set({ remindedAt: now }).where(and(eq(tasks.id, t.id), isNull(tasks.remindedAt))).returning({ id: tasks.id });
    if (!claimed) continue;
    await notify(db, [t.assigneeId], { type: "task", leadId: t.leadId, title: `${t.dueAt <= now ? "Overdue" : "Due soon"}: ${t.title}`, body: lead ? `About ${lead}` : null }, now);
  }
  // Still not done 3 hours after the deadline: tell the person who gave it and the team leader, once.
  const late = await db
    .select({ t: tasks, who: teamMembers })
    .from(tasks)
    .innerJoin(teamMembers, eq(teamMembers.id, tasks.assigneeId))
    .where(and(inArray(tasks.status, ACTIVE_TASK), isNull(tasks.escalatedAt), lt(tasks.dueAt, new Date(now.getTime() - 3 * 3_600_000)), gte(tasks.dueAt, new Date(now.getTime() - 7 * 86_400_000))));
  for (const { t, who } of late) {
    const [claimed] = await db.update(tasks).set({ escalatedAt: now }).where(and(eq(tasks.id, t.id), isNull(tasks.escalatedAt))).returning({ id: tasks.id });
    if (!claimed) continue;
    const [leader] = await supervisorsOf(db, who);
    const tell = [...new Set([t.createdBy, leader].filter((x): x is string => !!x && x !== t.assigneeId))];
    if (tell.length) await notify(db, tell, { type: "task", leadId: t.leadId, title: `${who.name}'s task is overdue: ${t.title}`, body: `Was due ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(t.dueAt)}` }, now);
  }
  return due.length;
}

/** Open tasks past due, per person. */
export async function overdueTaskCounts(db: DB, ids: string[], now = new Date()) {
  if (!ids.length) return new Map<string, number>();
  const rows = await db
    .select({ id: tasks.assigneeId, n: sql<number>`count(*)::int` })
    .from(tasks)
    .where(and(inArray(tasks.assigneeId, ids), inArray(tasks.status, ACTIVE_TASK), lt(tasks.dueAt, now)))
    .groupBy(tasks.assigneeId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

export const taskOrder = [asc(tasks.dueAt)];

/** People this person may give tasks to, for pickers: themselves first. */
export async function taskPeopleFor(db: DB, a: Actor) {
  const me = { id: a.id, name: a.name };
  if (!can(a, "leads.assign")) return [me];
  const owners = await visibleOwners(db, a);
  const rows = await db
    .select({ id: teamMembers.id, name: teamMembers.name })
    .from(teamMembers)
    .where(and(eq(teamMembers.active, true), isNull(teamMembers.deletedAt), sql`${teamMembers.role} <> 'partner'`, owners === "all" ? undefined : inArray(teamMembers.id, owners.length ? owners : [a.id])))
    .orderBy(asc(teamMembers.name));
  return [me, ...rows.filter((r) => r.id !== a.id)];
}

/** Rows for TaskList; names resolved, dates as ISO strings. */
export async function taskRows(db: DB, a: Actor, where: ReturnType<typeof and>, limit = 200) {
  const rows = await db
    .select({ t: tasks, leadName: leads.name })
    .from(tasks)
    .leftJoin(leads, eq(leads.id, tasks.leadId))
    .where(where)
    .orderBy(asc(tasks.dueAt))
    .limit(limit);
  const ids = [...new Set(rows.flatMap((r) => [r.t.assigneeId, r.t.createdBy].filter(Boolean) as string[]))];
  const names = new Map(ids.length ? (await db.select({ id: teamMembers.id, name: teamMembers.name }).from(teamMembers).where(inArray(teamMembers.id, ids))).map((m) => [m.id, m.name]) : []);
  const manager = can(a, "leads.assign");
  const now = Date.now();
  const comments = rows.length
    ? await db
        .select({ taskId: taskComments.taskId, body: taskComments.body, at: taskComments.createdAt, author: teamMembers.name })
        .from(taskComments)
        .leftJoin(teamMembers, eq(teamMembers.id, taskComments.authorId))
        .where(inArray(taskComments.taskId, rows.map((r) => r.t.id)))
        .orderBy(asc(taskComments.createdAt))
    : [];
  return rows.map(({ t, leadName }) => ({
    late: ACTIVE_TASK.includes(t.status) && t.dueAt.getTime() < now,
    id: t.id,
    ref: t.ref,
    category: t.category,
    blocker: t.blocker,
    recurrence: t.recurrence,
    assigneeId: t.assigneeId,
    canEdit: t.createdBy === a.id || manager,
    comments: comments.filter((c) => c.taskId === t.id).slice(-8).map((c) => ({ body: c.body, at: c.at.toISOString(), author: c.author ?? "System" })),
    title: t.title,
    note: t.note,
    dueAt: t.dueAt.toISOString(),
    status: t.status,
    priority: t.priority,
    leadId: t.leadId,
    leadName,
    assignee: names.get(t.assigneeId) ?? null,
    from: t.createdBy && t.createdBy !== t.assigneeId ? (names.get(t.createdBy) ?? null) : null,
    canCancel: t.createdBy === a.id || manager,
  }));
}
