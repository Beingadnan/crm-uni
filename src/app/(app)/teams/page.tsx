import Link from "next/link";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { teamComparison } from "@/lib/reportsMore";
import { PageHeader } from "@/components/common/bits";
import { TeamForm } from "@/components/admin/TeamForm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { teamMembers, teams } from "@/db/schema";
import { ROLE_LABEL } from "@/lib/permissions";
import { requirePerm } from "@/lib/server/session";

export const metadata = { title: "Teams" };

export default async function Teams() {
  const { db } = await requirePerm("team.manage");
  const [ts, people] = await Promise.all([
    db.select().from(teams).orderBy(asc(teams.name)),
    db.select().from(teamMembers).where(and(eq(teamMembers.active, true), ne(teamMembers.role, "partner"))).orderBy(asc(teamMembers.name)),
  ]);
  const opts = people.map((p) => ({ id: p.id, name: p.name, role: ROLE_LABEL[p.role] }));
  // Last 30 days for activity, live for open work.
  const to = new Date();
  const from = new Date(to.getTime() - 30 * 86_400_000);
  const perf = new Map((await teamComparison(db, { from, to })).map((r) => [r.id, r]));
  const [calls] = await Promise.all([
    db.execute(sql`select m.team_id as id, count(*)::int as n, count(*) filter (where a.outcome = 'spoke')::int as spoke from activities a join team_members m on m.id = a.actor_id where a.type = 'call' and a.created_at >= ${from} and m.team_id is not null group by 1`),
  ]);
  const callBy = new Map((calls as unknown as { rows: { id: string; n: number; spoke: number }[] }).rows.map((r) => [r.id, r]));
  return (
    <>
      <PageHeader
        title="Teams"
        description="A team leader sees their team's leads and performance. A branch manager sees every team in their branch."
      />
      {ts.map((t) => {
        const members = people.filter((p) => p.teamId === t.id);
        return (
          <Card key={t.id}>
            <CardHeader>
              <CardTitle className="font-display">
                {t.name}
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  {t.branch ? `${t.branch}, ` : ""}
                  {members.length} member{members.length === 1 ? "" : "s"}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {perf.get(t.id) ? (
                <dl className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg bg-muted/50 p-3 text-sm sm:grid-cols-4" aria-label={`${t.name}, last 30 days`}>
                  {(
                    [
                      ["Leads assigned", perf.get(t.id)!.assigned],
                      ["Contacted", perf.get(t.id)!.contacted],
                      ["Calls", callBy.get(t.id)?.n ?? 0],
                      ["Conversations", callBy.get(t.id)?.spoke ?? 0],
                      ["Applications", perf.get(t.id)!.applied],
                      ["Admissions", perf.get(t.id)!.admitted],
                      ["Overdue follow-ups now", perf.get(t.id)!.overdue],
                      ["Conversion", perf.get(t.id)!.assigned ? `${Math.round((perf.get(t.id)!.admitted / perf.get(t.id)!.assigned) * 100)}%` : "–"],
                    ] as const
                  ).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd className="font-semibold tabular">{v}</dd>
                    </div>
                  ))}
                  <p className="col-span-full text-xs text-muted-foreground">
                    Last 30 days. <Link href={`/reports?team=${t.id}`} className="underline">Full report</Link> or <Link href={`/team-today?team=${t.id}`} className="underline">today</Link>.
                  </p>
                </dl>
              ) : null}
              <TeamForm team={{ id: t.id, name: t.name, branch: t.branch, leaderId: t.leaderId, memberIds: members.map((m) => m.id) }} people={opts} />
            </CardContent>
          </Card>
        );
      })}
      <Card>
        <CardHeader>
          <CardTitle className="font-display">New team</CardTitle>
        </CardHeader>
        <CardContent>
          <TeamForm people={opts} />
        </CardContent>
      </Card>
    </>
  );
}
