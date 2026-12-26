import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { notifications, teamMembers, teams, type TeamMember } from "../db/schema.ts";

type Note = { type: (typeof notifications.$inferInsert)["type"]; leadId?: string | null; title: string; body?: string | null; refId?: string | null };

/** New and reassigned leads always notify; everything else respects each person's notification settings. */
export const ALWAYS_ON: Note["type"][] = ["assigned", "reassigned", "announcement"];

export async function notify(tx: DB, memberIds: (string | null | undefined)[], n: Note, now = new Date()) {
  let ids = [...new Set(memberIds.filter(Boolean) as string[])];
  if (!ids.length) return;
  if (!ALWAYS_ON.includes(n.type)) {
    const muted = await tx
      .select({ id: teamMembers.id })
      .from(teamMembers)
      .where(and(inArray(teamMembers.id, ids), sql`${n.type} = any(${teamMembers.notifyMute})`));
    const off = new Set(muted.map((m) => m.id));
    ids = ids.filter((id) => !off.has(id));
    if (!ids.length) return;
  }
  await tx.insert(notifications).values(ids.map((memberId) => ({ memberId, ...n, createdAt: now })));
}

/** Who looks after a counsellor: the leader of their team, their branch's manager, and the admins. */
export async function supervisorsOf(tx: DB, owner: TeamMember | null | undefined): Promise<string[]> {
  const out: string[] = [];
  let branch = owner?.branch ?? null;
  if (owner?.teamId) {
    const [t] = await tx.select().from(teams).where(eq(teams.id, owner.teamId));
    if (t?.leaderId && t.leaderId !== owner.id) out.push(t.leaderId);
    branch ??= t?.branch ?? null;
  }
  const bosses = await tx
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.active, true),
        or(
          inArray(teamMembers.role, ["super_admin", "admin"]),
          branch ? and(eq(teamMembers.role, "branch_manager"), eq(teamMembers.branch, branch)) : undefined,
        ),
      ),
    );
  out.push(...bosses.map((b) => b.id));
  return out.filter((id) => id !== owner?.id);
}

