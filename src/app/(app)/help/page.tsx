import Link from "next/link";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { LifeBuoy } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { HelpReply } from "@/components/team/HelpReply";
import { helpRequests, leads, teamMembers, teams } from "@/db/schema";
import { fmtAgo } from "@/lib/format";
import { HELP_STATUS_LABEL } from "@/lib/help";
import { visibleOwners } from "@/lib/leadActions";
import { can } from "@/lib/permissions";
import { requireMember } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Help requests" };

/**
 * Team leaders answer their team's requests here; owners see every team's unresolved ones.
 * Counsellors see only their own requests and the replies.
 */
export default async function Help({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { me, db } = await requireMember();
  const sp = await searchParams;
  const view = sp.view === "resolved" ? "resolved" : "open";
  const manager = can(me, "leads.assign") || can(me, "team.manage");
  const owners = manager ? await visibleOwners(db, me) : [me.id];
  const scope = owners === "all" ? undefined : or(eq(helpRequests.requesterId, me.id), inArray(helpRequests.requesterId, owners.length ? owners : [me.id]));
  const status = view === "resolved" ? eq(helpRequests.status, "resolved") : inArray(helpRequests.status, ["pending", "acknowledged", "in_progress"]);
  const rows = await db
    .select({ r: helpRequests, student: leads.name, who: teamMembers.name, teamId: teamMembers.teamId })
    .from(helpRequests)
    .innerJoin(teamMembers, eq(teamMembers.id, helpRequests.requesterId))
    .leftJoin(leads, eq(leads.id, helpRequests.leadId))
    .where(and(status, scope))
    .orderBy(desc(helpRequests.urgent), desc(helpRequests.createdAt))
    .limit(200);
  const teamName = new Map((await db.select({ id: teams.id, name: teams.name }).from(teams)).map((t) => [t.id, t.name]));
  const responderIds = [...new Set(rows.map((x) => x.r.respondedBy).filter(Boolean) as string[])];
  const responders = new Map(responderIds.length ? (await db.select({ id: teamMembers.id, name: teamMembers.name }).from(teamMembers).where(inArray(teamMembers.id, responderIds))).map((m) => [m.id, m.name]) : []);

  return (
    <>
      <PageHeader
        title={manager ? "Help requests" : "My help requests"}
        description={manager ? "When a counsellor asks for help with a student, it lands here. Reply, and they get a notification." : "What you asked your team leader, and their replies."}
      />
      <nav aria-label="Show" className="flex gap-2">
        {[
          ["open", "Open"],
          ["resolved", "Resolved"],
        ].map(([k, label]) => (
          <Link key={k} href={`/help?view=${k}`} className={cn("rounded-full border px-3 py-1 text-sm", view === k ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent")}>
            {label}
          </Link>
        ))}
      </nav>
      <section className="rounded-2xl border bg-card px-4 shadow-card">
        {rows.length ? (
          <ul className="divide-y">
            {rows.map(({ r, student, who, teamId }) => (
              <li key={r.id} className="py-4">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {r.urgent ? <span className="rounded bg-destructive px-1.5 text-[11px] font-semibold text-white">Urgent</span> : null}
                  <span className="font-medium">{r.kind}</span>
                  <span className={cn("rounded-full px-2 py-0.5 text-xs", r.status === "resolved" ? "bg-success/15 text-success" : r.status === "pending" ? "bg-warning/15 text-warning" : "bg-info/15 text-info")}>
                    {HELP_STATUS_LABEL[r.status]}
                  </span>
                  <span className="text-xs text-muted-foreground">{fmtAgo(r.createdAt)}</span>
                </div>
                <p className="mt-1 text-sm">{r.note}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {r.requesterId === me.id ? "You" : who}
                  {teamId && teamName.get(teamId) ? `, ${teamName.get(teamId)}` : ""}
                  {r.leadId && student ? (
                    <>
                      {" "}
                      about{" "}
                      <Link href={`/leads/${r.leadId}`} className="font-medium text-foreground hover:underline">
                        {student}
                      </Link>
                    </>
                  ) : null}
                </p>
                {r.response ? (
                  <p className="mt-2 rounded-lg bg-accent px-3 py-2 text-sm whitespace-pre-wrap">{r.response}</p>
                ) : null}
                {manager && r.requesterId !== me.id ? <HelpReply id={r.id} status={r.status} /> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground">
            <LifeBuoy className="size-6" aria-hidden />
            {view === "open" ? "No open help requests." : "Nothing resolved yet."}
          </p>
        )}
      </section>
    </>
  );
}
