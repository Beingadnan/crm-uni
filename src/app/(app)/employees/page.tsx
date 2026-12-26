import Link from "next/link";
import { and, asc, isNull, ne, sql } from "drizzle-orm";
import { Plus, UsersRound } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { DeleteMemberDialog } from "@/components/admin/DeleteMemberDialog";
import { MemberDialog } from "@/components/admin/MemberDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { teamMembers, teams } from "@/db/schema";
import { fmtAgo } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/permissions";
import { requirePerm } from "@/lib/server/session";
import { istDate } from "@/lib/time";

export const metadata = { title: "Employees" };

export default async function Employees() {
  const { me, db } = await requirePerm("team.manage");
  const [people, ts, open] = await Promise.all([
    db.select().from(teamMembers).where(and(ne(teamMembers.role, "partner"), isNull(teamMembers.deletedAt))).orderBy(asc(teamMembers.name)),
    db.select().from(teams).orderBy(asc(teams.name)),
    db.execute(sql`
      select m.id as owner_id,
        (select count(*) from leads l join statuses s on s.key = l.status_key where l.owner_id = m.id and not s.is_closed)::int as n,
        (select count(*) from leads l join statuses s on s.key = l.status_key where l.owner_id = m.id and not s.is_closed and l.next_follow_up_at < now() + interval '1 day')::int as due,
        (select count(*) from activities a where a.actor_id = m.id and a.type = 'call' and a.created_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')::int as calls,
        (select count(*) from leads l join statuses s on s.key = l.status_key where l.owner_id = m.id and s.is_admitted and l.stage_changed_at >= date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')::int as admitted
      from team_members m where m.deleted_at is null and m.role <> 'partner'`),
  ]);
  const stat = new Map((open as unknown as { rows: { owner_id: string; n: number; due: number; calls: number; admitted: number }[] }).rows.map((r) => [r.owner_id, r]));
  const openBy = new Map([...stat].map(([k, v]) => [k, v.n]));
  const teamName = new Map(ts.map((t) => [t.id, t.name]));
  const today = istDate(new Date());
  const teamOpts = ts.map((t) => ({ id: t.id, name: t.name }));
  const canSuper = me.role === "super_admin";
  const takers = people.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name }));
  return (
    <>
      <PageHeader title="Employees" description="Who can sign in, their role, shift, daily lead limit and leave.">
        <Button asChild size="sm" variant="outline">
          <Link href="/teams">
            <UsersRound /> Teams
          </Link>
        </Button>
        <MemberDialog
          teams={teamOpts}
          canMakeSuper={canSuper}
          trigger={
            <Button size="sm" className="bg-brand text-brand-foreground hover:bg-brand/90">
              <Plus /> Add employee
            </Button>
          }
        />
      </PageHeader>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Team</TableHead>
              <TableHead>Shift</TableHead>
              <TableHead className="text-right">Daily limit</TableHead>
              <TableHead className="text-right">Open leads</TableHead>
              <TableHead className="text-right">Follow-ups due</TableHead>
              <TableHead className="text-right">Calls today</TableHead>
              <TableHead className="text-right">Admissions this month</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>
                <span className="sr-only">Edit</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {people.map((p) => {
              const leave = p.onLeaveUntil && p.onLeaveUntil >= today;
              return (
                <TableRow key={p.id} className={!p.active ? "opacity-60" : undefined}>
                  <TableCell>
                    <Link href={`/employees/${p.id}`} className="font-medium hover:underline">
                      {p.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {p.email}
                      {p.authUserId ? "" : ", not signed in yet"}
                    </p>
                  </TableCell>
                  <TableCell>{ROLE_LABEL[p.role]}</TableCell>
                  <TableCell>{p.teamId ? teamName.get(p.teamId) : p.branch ? `Branch: ${p.branch}` : ""}</TableCell>
                  <TableCell className="whitespace-nowrap tabular">
                    {p.workStart} to {p.workEnd}
                  </TableCell>
                  <TableCell className="text-right tabular">{p.receivesLeads ? p.dailyCap : "–"}</TableCell>
                  <TableCell className="text-right tabular">{openBy.get(p.id) ?? 0}</TableCell>
                  <TableCell className="text-right tabular">{stat.get(p.id)?.due ?? 0}</TableCell>
                  <TableCell className="text-right tabular">{stat.get(p.id)?.calls ?? 0}</TableCell>
                  <TableCell className="text-right tabular">{stat.get(p.id)?.admitted ?? 0}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {!p.active ? <Badge variant="outline">Disabled</Badge> : null}
                      {leave ? <Badge variant="outline" className="border-warning/40 text-warning">On leave to {p.onLeaveUntil}</Badge> : null}
                      {p.active && p.receivesLeads && !leave ? <Badge variant="outline" className="border-success/40 text-success">Getting leads</Badge> : null}
                    </div>
                    {p.lastAssignedAt ? <p className="mt-0.5 text-xs text-muted-foreground">Last lead {fmtAgo(p.lastAssignedAt)}</p> : null}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      {p.role !== "super_admin" || canSuper ? (
                        <MemberDialog m={p} teams={teamOpts} canMakeSuper={canSuper} trigger={<Button size="sm" variant="ghost">Edit</Button>} />
                      ) : null}
                      {canSuper && p.id !== me.id ? (
                        <DeleteMemberDialog member={{ id: p.id, name: p.name }} openLeads={openBy.get(p.id) ?? 0} people={takers.filter((t) => t.id !== p.id)} />
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
