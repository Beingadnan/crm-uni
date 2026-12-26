import { notFound } from "next/navigation";
import { and, asc, desc, eq, isNull, isNotNull } from "drizzle-orm";
import { Megaphone } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { AnnounceDialog } from "@/components/team/AnnounceDialog";
import { AnnouncementOps } from "@/components/team/AnnouncementOps";
import { Button } from "@/components/ui/button";
import { announcements, teamMembers, teams } from "@/db/schema";
import { readStatus } from "@/lib/announcements";
import { fmtAgo, fmtDay } from "@/lib/format";
import { can } from "@/lib/permissions";
import { requireMember } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Announcements" };

const TAG: Record<string, string> = { urgent: "bg-destructive text-white", important: "bg-warning-soft text-warning" };

/** Send a message to everyone or one team, and see who has read it. */
export default async function Announcements({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { me, db } = await requireMember();
  const all = can(me, "settings.manage") || can(me, "team.manage");
  const myTeams = await db
    .select({ id: teams.id, name: teams.name })
    .from(teams)
    .where(all ? undefined : eq(teams.leaderId, me.id))
    .orderBy(asc(teams.name));
  if (!all && !myTeams.length) notFound();
  const archived = (await searchParams).show === "archived";
  const sent = await db
    .select({ a: announcements, by: teamMembers.name })
    .from(announcements)
    .leftJoin(teamMembers, eq(teamMembers.id, announcements.createdBy))
    .where(and(archived ? isNotNull(announcements.archivedAt) : isNull(announcements.archivedAt), all ? undefined : eq(announcements.createdBy, me.id)))
    .orderBy(desc(announcements.createdAt))
    .limit(50);
  const reads = await readStatus(
    db,
    sent.map((x) => x.a.id),
  );
  const teamName = new Map((await db.select({ id: teams.id, name: teams.name }).from(teams)).map((t) => [t.id, t.name]));
  const now = new Date();

  return (
    <>
      <PageHeader title="Announcements" description={all ? "Message everyone or one team. It shows on their dashboard and in notifications." : "Message your team. It shows on their dashboard and in notifications."}>
        <AnnounceDialog everyone={all} teams={myTeams} />
      </PageHeader>
      <nav className="flex gap-2 text-sm" aria-label="Show">
        <a href="/announcements" className={cn("rounded-full border px-3 py-1", !archived ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent")}>
          Current
        </a>
        <a href="/announcements?show=archived" className={cn("rounded-full border px-3 py-1", archived ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent")}>
          Archived
        </a>
      </nav>
      <section className="rounded-2xl border bg-card p-4 shadow-card" aria-label="Sent">
        {sent.length ? (
          <ul className="flex flex-col divide-y">
            {sent.map(({ a, by }) => {
              const r = reads.get(a.id) ?? { read: 0, total: a.recipients, unread: [] };
              const expired = a.expiresAt && a.expiresAt.getTime() < now.getTime();
              return (
                <li key={a.id} className="flex flex-wrap items-start gap-3 py-3">
                  <Megaphone className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      {a.priority !== "normal" ? <span className={cn("mr-1.5 rounded px-1.5 text-[11px] font-semibold", TAG[a.priority])}>{a.priority === "urgent" ? "Urgent" : "Important"}</span> : null}
                      {a.title}
                    </p>
                    {a.body ? <p className="mt-0.5 text-sm whitespace-pre-wrap text-muted-foreground">{a.body}</p> : null}
                    <p className="mt-1 text-xs text-muted-foreground">
                      To {a.teamId ? (teamName.get(a.teamId) ?? "a team") : "everyone"}. {all && by ? `By ${by}, ` : ""}
                      {fmtAgo(a.createdAt, now)}
                      {a.expiresAt ? `. ${expired ? "Ended" : "Shows until"} ${fmtDay(a.expiresAt)}` : ""}
                    </p>
                    <p className="mt-1 text-xs">
                      <b className="tabular">
                        {r.read} of {r.total}
                      </b>{" "}
                      read
                      {r.unread.length ? <span className="text-muted-foreground">. Not yet: {r.unread.slice(0, 8).join(", ")}{r.unread.length > 8 ? ` and ${r.unread.length - 8} more` : ""}</span> : null}
                    </p>
                  </div>
                  {!archived ? (
                    <div className="flex flex-wrap gap-1.5">
                      <AnnounceDialog
                        everyone={all}
                        teams={myTeams}
                        edit={{ id: a.id, title: a.title, body: a.body, priority: a.priority, expiresAt: a.expiresAt?.toISOString() ?? null }}
                        trigger={
                          <Button size="sm" variant="ghost">
                            Edit
                          </Button>
                        }
                      />
                      <AnnouncementOps id={a.id} canRemind={r.unread.length > 0} title={a.title} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{archived ? "Nothing archived." : "Nothing sent yet."}</p>
        )}
      </section>
    </>
  );
}
