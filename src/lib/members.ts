import { and, eq, gte, sql, inArray } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import {
  activities,
  appointments,
  auditLog,
  leads,
  partners,
  tasks,
  teamMembers,
  teams,
} from "../db/schema.ts";
import { ActionError } from "./leadActions.ts";
import type { Actor } from "./permissions.ts";

/**
 * Deletes an employee: their students (open and closed) and upcoming sessions move to another person,
 * then the account is closed for good. The row is kept, renamed out of the way, so the history still
 * shows who did what. Only a super admin may do this.
 */
export async function deleteMember(
  db: DB,
  a: Actor,
  memberId: string,
  moveToId: string,
  now = new Date(),
) {
  if (a.role !== "super_admin")
    throw new ActionError("Only the owner can delete employees");
  if (memberId === a.id) throw new ActionError("You can't delete yourself");
  if (memberId === moveToId)
    throw new ActionError("Pick someone else to take their students");
  const [m] = await db
    .select()
    .from(teamMembers)
    .where(eq(teamMembers.id, memberId));
  if (!m || m.deletedAt) throw new ActionError("Employee not found");
  if (m.role === "partner")
    throw new ActionError(
      "Remove partner logins from their page under Partners",
    );
  const [to] = await db
    .select()
    .from(teamMembers)
    .where(eq(teamMembers.id, moveToId));
  if (!to || to.deletedAt || !to.active || to.role === "partner")
    throw new ActionError("Pick an active employee to take their students");

  return db.transaction(async (tx) => {
    const moved = await tx
      .update(leads)
      .set({ ownerId: to.id, updatedAt: now })
      .where(eq(leads.ownerId, m.id))
      .returning({ id: leads.id });
    if (moved.length) {
      await tx.insert(activities).values(
        moved.map((l) => ({
          leadId: l.id,
          actorId: a.id,
          type: "reassigned" as const,
          body: `${m.name} was removed; moved to ${to.name}`,
          meta: { from: m.id, to: to.id, reason: "employee deleted" },
          createdAt: now,
        })),
      );
    }
    const sessions = await tx
      .update(appointments)
      .set({ ownerId: to.id })
      .where(
        and(
          eq(appointments.ownerId, m.id),
          eq(appointments.status, "scheduled"),
          gte(appointments.startsAt, now),
        ),
      )
      .returning({ id: appointments.id });
    await tx
      .update(tasks)
      .set({ assigneeId: to.id })
      .where(
        and(
          eq(tasks.assigneeId, m.id),
          inArray(tasks.status, ["open", "in_progress", "waiting", "blocked"]),
        ),
      );
    await tx
      .update(teams)
      .set({ leaderId: null })
      .where(eq(teams.leaderId, m.id));
    await tx
      .update(partners)
      .set({ managerId: to.id })
      .where(eq(partners.managerId, m.id));
    await tx
      .update(teamMembers)
      .set({
        active: false,
        receivesLeads: false,
        deletedAt: now,
        authUserId: null,
        // Frees the email so the person could be added again later.
        email: sql`'deleted-' || ${teamMembers.id}::text || '@removed.invalid'`,
      })
      .where(eq(teamMembers.id, m.id));
    await tx.insert(auditLog).values({
      actorId: a.id,
      action: "member.delete",
      entity: "member",
      entityId: m.id,
      data: {
        name: m.name,
        email: m.email,
        movedTo: to.id,
        leads: moved.length,
        sessions: sessions.length,
      },
    });
    return {
      name: m.name,
      leads: moved.length,
      sessions: sessions.length,
      to: to.name,
    };
  });
}

/** Open leads, follow-ups due today and overdue ones per person, for fair assignment pickers. */
export async function workloadOf(db: DB, ids: string[]): Promise<Map<string, { open: number; due: number; overdue: number }>> {
  const out = new Map<string, { open: number; due: number; overdue: number }>();
  if (!ids.length) return out;
  const res = await db.execute(sql`
    select l.owner_id as id, count(*)::int as open,
      count(*) filter (where l.next_follow_up_at < now() + interval '1 day')::int as due,
      count(*) filter (where l.next_follow_up_at < now() - interval '15 minutes')::int as overdue
    from leads l join statuses s on s.key = l.status_key
    where not s.is_closed and l.owner_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})
    group by l.owner_id`);
  for (const r of (res as unknown as { rows: { id: string; open: number; due: number; overdue: number }[] }).rows) out.set(r.id, r);
  return out;
}

export const workloadLabel = (name: string, w?: { open: number; due: number; overdue: number }) =>
  `${name}: ${w?.open ?? 0} open, ${w?.due ?? 0} due${w?.overdue ? `, ${w.overdue} overdue` : ""}`;
