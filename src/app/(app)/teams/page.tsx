import { and, asc, eq, ne } from "drizzle-orm";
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
            <CardContent>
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
