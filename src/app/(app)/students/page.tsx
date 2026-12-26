import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { BadgeIndianRupee, GraduationCap, School, Wallet } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/common/bits";
import { Kpi, PersonAvatar, StagePill } from "@/components/common/visual";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { leads, partners, statuses, teamMembers } from "@/db/schema";
import { fmtDay } from "@/lib/format";
import { leadScope } from "@/lib/leadActions";
import { rupees } from "@/lib/server/analytics";
import { requireMember } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Students" };

/** Admitted and enrolled students: what they joined, their enrolment number, and what they still owe. */
export default async function Students({ searchParams }: { searchParams: Promise<{ q?: string; due?: string }> }) {
  const { me, db } = await requireMember();
  const sp = await searchParams;
  const scope = await leadScope(db, me);
  const q = (sp.q ?? "").trim().slice(0, 80);
  const rows = await db
    .select({
      l: leads,
      st: statuses,
      owner: teamMembers.name,
      partner: sql<string | null>`coalesce(${partners.company}, ${partners.name})`,
      paid: sql<number>`(select coalesce(sum(amount_paise), 0) from payments p where p.lead_id = ${leads.id})::bigint`,
      app: sql<{ course: string; university: string; intake: string | null; enrollment_no: string | null; admitted_at: string | null } | null>`(
        select json_build_object('course', a.course, 'university', a.university, 'intake', a.intake, 'enrollment_no', a.enrollment_no, 'admitted_at', a.admitted_at)
        from applications a where a.lead_id = ${leads.id} and a.status = 'accepted' order by a.admitted_at desc nulls last limit 1)`,
    })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .leftJoin(teamMembers, eq(teamMembers.id, leads.ownerId))
    .leftJoin(partners, eq(partners.id, leads.partnerId))
    .where(and(eq(statuses.isAdmitted, true), scope, q ? sql`(${leads.name} ilike ${`%${q}%`} or ${leads.phone} like ${`%${q.replace(/\D/g, "")}%`})` : undefined))
    .orderBy(desc(leads.stageChangedAt))
    .limit(2000);
  const list = rows
    .map((r) => ({ ...r, paid: Number(r.paid), balance: r.l.feeTotalPaise ? Math.max(0, r.l.feeTotalPaise - Number(r.paid)) : null }))
    .filter((r) => sp.due !== "1" || (r.balance ?? 0) > 0);
  const total = rows.reduce((a, r) => a + Number(r.paid), 0);
  const due = list.reduce((a, r) => a + (r.balance ?? 0), 0);

  return (
    <>
      <PageHeader title="Students" description="Everyone admitted or enrolled, with their enrolment number and fees." />
      <section aria-label="Student numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Admitted" value={rows.filter((r) => !r.st.isEnrolled).length} icon={GraduationCap} hue={155} />
        <Kpi label="Enrolled" value={rows.filter((r) => r.st.isEnrolled).length} icon={School} hue={282} />
        <Kpi label="Fees collected" value={rupees(total)} icon={Wallet} hue={235} />
        <Kpi label="Fees still due" value={rupees(due)} icon={BadgeIndianRupee} hue={50} href="/students?due=1" />
      </section>
      <form method="get" action="/students" className="flex flex-wrap items-center gap-2">
        <input name="q" defaultValue={q} placeholder="Search name or mobile" className="h-9 w-64 rounded-md border bg-card px-3 text-sm" aria-label="Search students" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="due" value="1" defaultChecked={sp.due === "1"} className="accent-[var(--primary)]" /> Only with fees due
        </label>
        <button className="h-9 rounded-md border bg-card px-3 text-sm hover:bg-accent">Apply</button>
      </form>
      {list.length ? (
        <div className="overflow-x-auto rounded-2xl border bg-card shadow-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Student</TableHead>
                <TableHead>Course</TableHead>
                <TableHead>Enrolment no.</TableHead>
                <TableHead>Admitted</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead className="text-right">Fee</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Due</TableHead>
                <TableHead>Counsellor</TableHead>
                <TableHead>Partner</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map(({ l, st, owner, partner, paid, balance, app }) => (
                <TableRow key={l.id}>
                  <TableCell>
                    <Link href={`/leads/${l.id}`} className="flex items-center gap-2 font-medium hover:underline">
                      <PersonAvatar name={l.name} size={26} /> {l.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-sm">{app ? `${app.course}, ${app.university}` : [l.course, l.university].filter(Boolean).join(", ") || "–"}</TableCell>
                  <TableCell className="text-sm">{app?.enrollment_no ?? "–"}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{app?.admitted_at ? fmtDay(new Date(app.admitted_at)) : l.stageChangedAt ? fmtDay(l.stageChangedAt) : "–"}</TableCell>
                  <TableCell>
                    <StagePill stageKey={st.key} label={st.label} tone={st.tone} />
                  </TableCell>
                  <TableCell className="text-right tabular">{l.feeTotalPaise ? rupees(l.feeTotalPaise) : "–"}</TableCell>
                  <TableCell className="text-right tabular">{paid ? rupees(paid) : "–"}</TableCell>
                  <TableCell className={cn("text-right tabular", balance ? "font-semibold text-warning" : "text-muted-foreground")}>{balance === null ? "–" : balance ? rupees(balance) : "Paid"}</TableCell>
                  <TableCell className="text-sm">{owner ?? "–"}</TableCell>
                  <TableCell className="text-sm">{partner ?? "–"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <EmptyState title={rows.length ? "No one matches" : "No admitted students yet"} icon={GraduationCap}>
          {rows.length ? "Try another search." : "Students appear here when you confirm their admission from their page."}
        </EmptyState>
      )}
    </>
  );
}
