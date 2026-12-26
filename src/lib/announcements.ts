import { and, desc, eq, gt, isNull, ne, or, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { announcements, notifications, teamMembers, teams } from "../db/schema.ts";
import { ActionError } from "./leadActions.ts";
import { notify } from "./notify.ts";
import { can, type Actor } from "./permissions.ts";

export const ANNOUNCE_PRIORITY = ["normal", "important", "urgent"] as const;
export type AnnouncePriority = (typeof ANNOUNCE_PRIORITY)[number];

const canAll = (a: Actor) => can(a, "settings.manage") || can(a, "team.manage");

async function recipientsFor(db: DB, a: Actor, teamId: string | null) {
  if (!teamId) {
    if (!canAll(a)) throw new ActionError("Only admins can message everyone. Pick your team.");
    return (await db.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.active, true), ne(teamMembers.role, "partner"), isNull(teamMembers.deletedAt)))).map((r) => r.id).filter((id) => id !== a.id);
  }
  const [t] = await db.select().from(teams).where(eq(teams.id, teamId));
  if (!t) throw new ActionError("Pick a team");
  if (!canAll(a) && t.leaderId !== a.id) throw new ActionError("You can message only the team you lead");
  return (await db.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.teamId, t.id), eq(teamMembers.active, true), isNull(teamMembers.deletedAt)))).map((r) => r.id).filter((id) => id !== a.id);
}

export async function createAnnouncement(db: DB, a: Actor, input: { teamId: string | null; title: string; body: string; priority: AnnouncePriority; expiresAt: Date | null }, now = new Date()) {
  const ids = await recipientsFor(db, a, input.teamId);
  if (!ids.length) throw new ActionError("No one to send it to");
  if (input.expiresAt && input.expiresAt.getTime() <= now.getTime()) throw new ActionError("The end date must be in the future");
  const [row] = await db
    .insert(announcements)
    .values({ title: input.title, body: input.body || null, priority: input.priority, teamId: input.teamId, createdBy: a.id, expiresAt: input.expiresAt, recipients: ids.length, createdAt: now })
    .returning();
  await sendNotes(db, ids, row, a, now);
  return row;
}

async function sendNotes(db: DB, ids: string[], row: typeof announcements.$inferSelect, a: Actor, now: Date, prefix = "") {
  const tag = row.priority === "urgent" ? "Urgent: " : row.priority === "important" ? "Important: " : "";
  // refId links each note to the announcement, so read receipts work.
  await notify(db, ids, { type: "announcement", leadId: null, title: `${prefix}${tag}${row.title}`, body: `${row.body ? `${row.body} ` : ""}(from ${a.name})`, refId: row.id }, now);
}

async function editable(db: DB, a: Actor, id: string) {
  const [row] = await db.select().from(announcements).where(eq(announcements.id, id));
  if (!row) throw new ActionError("Announcement not found");
  if (row.createdBy !== a.id && !canAll(a)) throw new ActionError("Only the sender or an admin can change it");
  return row;
}

export async function editAnnouncement(db: DB, a: Actor, id: string, patch: { title: string; body: string; priority: AnnouncePriority; expiresAt: Date | null }, now = new Date()) {
  await editable(db, a, id);
  await db.update(announcements).set({ title: patch.title, body: patch.body || null, priority: patch.priority, expiresAt: patch.expiresAt, updatedAt: now }).where(eq(announcements.id, id));
}

export async function archiveAnnouncement(db: DB, a: Actor, id: string, now = new Date()) {
  await editable(db, a, id);
  await db.update(announcements).set({ archivedAt: now }).where(eq(announcements.id, id));
}

/** Nudges only the people who have not read it yet. */
export async function remindUnread(db: DB, a: Actor, id: string, now = new Date()) {
  const row = await editable(db, a, id);
  const unread = await db.select({ id: notifications.memberId }).from(notifications).where(and(eq(notifications.refId, row.id), isNull(notifications.readAt)));
  const ids = [...new Set(unread.map((u) => u.id))];
  if (!ids.length) throw new ActionError("Everyone has read it");
  await sendNotes(db, ids, row, a, now, "Reminder: ");
  return ids.length;
}

/** Read counts and who has not read, per announcement. */
export async function readStatus(db: DB, ids: string[]) {
  if (!ids.length) return new Map<string, { read: number; total: number; unread: string[] }>();
  const rows = (await db.execute(sql`
    select n.ref_id as id, n.member_id, bool_or(n.read_at is not null) as read, m.name
    from notifications n join team_members m on m.id = n.member_id
    where n.ref_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})
    group by n.ref_id, n.member_id, m.name`)) as unknown as { rows: { id: string; member_id: string; read: boolean; name: string }[] };
  const out = new Map<string, { read: number; total: number; unread: string[] }>();
  for (const r of rows.rows) {
    const x = out.get(r.id) ?? { read: 0, total: 0, unread: [] };
    x.total++;
    if (r.read) x.read++;
    else x.unread.push(r.name);
    out.set(r.id, x);
  }
  return out;
}

/** Live announcements for one person: everyone's plus their team's, newest first. */
export async function activeFor(db: DB, member: { id: string; teamId: string | null }, now = new Date()) {
  return db
    .select()
    .from(announcements)
    .where(and(isNull(announcements.archivedAt), or(isNull(announcements.expiresAt), gt(announcements.expiresAt, now)), member.teamId ? or(isNull(announcements.teamId), eq(announcements.teamId, member.teamId)) : isNull(announcements.teamId)))
    .orderBy(desc(announcements.createdAt))
    .limit(5);
}
