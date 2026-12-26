import Link from "next/link";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { BadgeIndianRupee, GraduationCap, Handshake, Plus, Users } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/common/bits";
import { Kpi, PersonAvatar } from "@/components/common/visual";
import { PartnerDialog } from "@/components/partners/PartnerForms";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { partners, teamMembers } from "@/db/schema";
import { fmtAgo } from "@/lib/format";
import { commissionText, PARTNER_STATUS_LABEL, partnerStats } from "@/lib/partners";
import { can } from "@/lib/permissions";
import { rupees } from "@/lib/server/analytics";
import { requirePerm } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Partners" };

const STATUS_HUE = { prospect: 235, agreement_sent: 68, active: 160, inactive: 260 } as const;
const VIEWS = [
  ["all", "All"],
  ["active", "Active"],
  ["prospect", "Prospects"],
  ["agreement_sent", "Agreement sent"],
  ["inactive", "Inactive"],
] as const;

export default async function Partners({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { me, db } = await requirePerm("partners.view");
  const sp = await searchParams;
  const view = VIEWS.some(([k]) => k === sp.status) ? (sp.status as (typeof VIEWS)[number][0]) : "all";
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 330 * 60_000);
  const [all, managers, [month]] = await Promise.all([
    db.select().from(partners).orderBy(desc(partners.status), asc(partners.name)),
    db
      .select({ id: teamMembers.id, name: teamMembers.name })
      .from(teamMembers)
      .where(and(eq(teamMembers.active, true), ne(teamMembers.role, "partner"), inArray(teamMembers.role, ["super_admin", "admin", "branch_manager", "team_leader", "marketing_manager"])))
      .orderBy(asc(teamMembers.name)),
    db.execute(sql`
      select count(*) filter (where l.created_at >= ${monthStart})::int as fresh,
             count(*) filter (where s.is_admitted)::int as admitted
      from leads l join statuses s on s.key = l.status_key where l.partner_id is not null`).then((r) => (r as unknown as { rows: { fresh: number; admitted: number }[] }).rows),
  ]);
  const stats = await partnerStats(db);
  const list = view === "all" ? all : all.filter((p) => p.status === view);
  const pendingSum = [...stats.values()].reduce((a, b) => a + b.pending, 0);
  const approvedSum = [...stats.values()].reduce((a, b) => a + b.approved, 0);
  const paidSum = [...stats.values()].reduce((a, b) => a + b.paid, 0);
  const [openReq] = await db.execute(sql`select count(*)::int as n from partner_requests where status <> 'resolved'`).then((r) => (r as unknown as { rows: { n: number }[] }).rows);
  const manage = can(me, "partners.manage");
  const counts = Object.fromEntries(VIEWS.map(([k]) => [k, k === "all" ? all.length : all.filter((p) => p.status === k).length]));
  const managerName = new Map(managers.map((m) => [m.id, m.name]));

  return (
    <>
      <PageHeader title="Partners" description="Agents and centres who send us students: who brought whom, how far each student got, and what we owe them.">
        {manage ? (
          <PartnerDialog
            managers={managers}
            trigger={
              <Button size="sm" className="bg-brand text-brand-foreground hover:bg-brand/90">
                <Plus /> Add partner
              </Button>
            }
          />
        ) : null}
      </PageHeader>

      <section aria-label="Partner numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Active partners" value={counts.active} icon={Handshake} hue={160} hint={<span>{counts.prospect} prospects</span>} />
        <Kpi label="Students this month" value={month?.fresh ?? 0} icon={Users} hue={235} hint={<span>from partners</span>} />
        <Kpi label="Admitted via partners" value={month?.admitted ?? 0} icon={GraduationCap} hue={305} hint={<span>all time</span>} />
        <Kpi label="Commission to approve" value={rupees(pendingSum)} icon={BadgeIndianRupee} hue={68} hint={<span>{rupees(approvedSum)} approved, not yet paid</span>} />
        <Kpi label="Commission paid" value={rupees(paidSum)} icon={BadgeIndianRupee} hue={155} hint={<span>{openReq?.n ?? 0} open partner requests</span>} />
      </section>

      <nav aria-label="Filter partners" className="flex flex-wrap gap-1.5">
        {VIEWS.map(([k, label]) => (
          <Link
            key={k}
            href={k === "all" ? "/partners" : `/partners?status=${k}`}
            aria-current={view === k ? "page" : undefined}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-sm font-medium transition-colors hover:bg-accent",
              view === k && "border-transparent bg-primary text-primary-foreground hover:bg-primary/90",
            )}
          >
            {label}
            <span className={cn("rounded-full px-1.5 text-xs tabular", view === k ? "bg-white/20" : "bg-muted text-muted-foreground")}>{counts[k]}</span>
          </Link>
        ))}
      </nav>

      {list.length ? (
        <div className="overflow-x-auto rounded-2xl border bg-card shadow-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Partner</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Students</TableHead>
                <TableHead className="text-right">Open</TableHead>
                <TableHead className="text-right">Applied</TableHead>
                <TableHead className="text-right">Admitted</TableHead>
                <TableHead>Commission</TableHead>
                <TableHead className="text-right">Due</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead>Last student</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((p) => {
                const st = stats.get(p.id);
                return (
                  <TableRow key={p.id}>
                    <TableCell>
                      <Link href={`/partners/${p.id}`} className="flex items-center gap-3 font-medium hover:underline">
                        <PersonAvatar name={p.company || p.name} size={32} />
                        <span className="min-w-0">
                          <span className="block truncate">{p.company || p.name}</span>
                          <span className="block truncate text-xs font-normal text-muted-foreground">
                            {[p.company ? p.name : null, p.city, p.managerId ? `with ${managerName.get(p.managerId) ?? "team"}` : null].filter(Boolean).join(", ") || p.kind || ""}
                          </span>
                        </span>
                      </Link>
                    </TableCell>
                    <TableCell>
                      <span style={{ "--h": STATUS_HUE[p.status] } as React.CSSProperties} className="hue-soft rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap">
                        {PARTNER_STATUS_LABEL[p.status]}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular">{st?.students ?? 0}</TableCell>
                    <TableCell className="text-right tabular">{st?.open ?? 0}</TableCell>
                    <TableCell className="text-right tabular">{st?.applied ?? 0}</TableCell>
                    <TableCell className="text-right font-semibold tabular">{st?.admitted ?? 0}</TableCell>
                    <TableCell className="text-sm whitespace-nowrap text-muted-foreground">{commissionText(p)}</TableCell>
                    <TableCell className={cn("text-right tabular", st?.due ? "font-semibold text-warning" : "text-muted-foreground")}>{st?.due ? rupees(st.due) : "–"}{st?.pending ? <span className="block text-[11px] font-normal text-muted-foreground">{rupees(st.pending)} to approve</span> : null}</TableCell>
                    <TableCell className="text-right text-muted-foreground tabular">{st?.paid ? rupees(st.paid) : "–"}</TableCell>
                    <TableCell className="text-sm whitespace-nowrap text-muted-foreground">{st?.last_student ? fmtAgo(new Date(st.last_student), now) : "None yet"}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : (
        <EmptyState title={all.length ? "No partners in this view" : "No partners yet"} icon={Handshake}>
          {all.length
            ? "Try another filter."
            : "Add your first admission partner. People who fill the partner form on the website appear here as prospects automatically."}
        </EmptyState>
      )}
      {list.length ? <p className="text-xs text-muted-foreground">Commission is booked automatically when a partner&apos;s student reaches Admitted. Finance approves and marks it paid.</p> : null}
    </>
  );
}
