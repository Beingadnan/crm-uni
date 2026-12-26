import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { Megaphone } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { AnnounceDialog } from "@/components/team/AnnounceDialog";
import { auditLog, teamMembers, teams } from "@/db/schema";
import { fmtAgo } from "@/lib/format";
import { can } from "@/lib/permissions";
import { requireMember } from "@/lib/server/session";

export const metadata = { title: "Announcements" };

/** Send a message to everyone or one team, and see what was sent. */
export default async function Announcements() {
  const { me, db } = await requireMember();
  const all = can(me, "settings.manage") || can(me, "team.manage");
  const myTeams = await db
    .select({ id: teams.id, name: teams.name })
    .from(teams)
    .where(all ? undefined : eq(teams.leaderId, me.id))
    .orderBy(asc(teams.name));
  if (!all && !myTeams.length) notFound();
  const sent = await db
    .select({ id: auditLog.id, data: auditLog.data, at: auditLog.createdAt, by: teamMembers.name, teamId: auditLog.entityId })
    .from(auditLog)
    .leftJoin(teamMembers, eq(teamMembers.id, auditLog.actorId))
    .where(and(eq(auditLog.action, "announcement"), all ? undefined : eq(auditLog.actorId, me.id)))
    .orderBy(desc(auditLog.createdAt))
    .limit(30);
  const teamName = new Map((await db.select({ id: teams.id, name: teams.name }).from(teams)).map((t) => [t.id, t.name]));

  return (
    <>
      <PageHeader title="Announcements" description={all ? "Message everyone or one team. It arrives in their notifications." : "Message your team. It arrives in their notifications."}>
        <AnnounceDialog everyone={all} teams={myTeams} />
      </PageHeader>
      <section className="rounded-2xl border bg-card p-4 shadow-card" aria-label="Sent">
        <h2 className="font-display font-semibold">Sent</h2>
        {sent.length ? (
          <ul className="mt-2 flex flex-col divide-y">
            {sent.map((x) => {
              const d = (x.data ?? {}) as { title?: string; count?: number };
              return (
                <li key={x.id} className="flex items-start gap-3 py-3">
                  <Megaphone className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{d.title}</p>
                    <p className="text-xs text-muted-foreground">
                      To {x.teamId ? (teamName.get(x.teamId) ?? "a team") : "everyone"}, {d.count ?? 0} people. {all && x.by ? `By ${x.by}, ` : ""}
                      {fmtAgo(x.at)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">Nothing sent yet.</p>
        )}
      </section>
    </>
  );
}
