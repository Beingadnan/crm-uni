import Link from "next/link";
import { and, asc, eq, sql } from "drizzle-orm";
import { BadgeIndianRupee, CalendarCheck, FileText, GraduationCap, Hourglass, School, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/common/bits";
import { Kpi, PersonAvatar, StagePill } from "@/components/common/visual";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { leads, partners, statuses, teamMembers, teams } from "@/db/schema";
import { fmtDay } from "@/lib/format";
import { leadScope } from "@/lib/leadActions";
import { can } from "@/lib/permissions";
import { rupees } from "@/lib/server/analytics";
import { requireMember } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Admissions" };

const PERIODS = [
  ["all", "Any time"],
  ["month", "This month"],
  ["last", "Last month"],
  ["90", "Last 90 days"],
] as const;
const STATES = [
  ["all", "Admitted and enrolled"],
  ["waiting", "Admitted, not enrolled yet"],
  ["enrolled", "Enrolled"],
] as const;

type Sp = { q?: string; period?: string; who?: string; team?: string; state?: string; due?: string };

/** Start of this month and last month in India time, as instants. */
function monthStarts(now: Date) {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth();
  const at = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 1) - 330 * 60_000);
  return { thisMonth: at(y, m), lastMonth: at(m === 0 ? y - 1 : y, (m + 11) % 12) };
}

/**
 * Every admitted or enrolled student in one place: when they were admitted, by whom, whether they
 * have enrolled, and what fees are left. Owners see everyone with a per-counsellor summary;
 * counsellors see their own students.
 */
export default async function Admissions({ searchParams }: { searchParams: Promise<Sp> }) {
  const { me, db } = await requireMember();
  const sp = await searchParams;
  const scope = await leadScope(db, me);
  const seesTeam = can(me, "leads.view_all") || can(me, "leads.view_branch") || can(me, "leads.view_team");
  const q = (sp.q ?? "").trim().slice(0, 80);
  const period = PERIODS.find((p) => p[0] === sp.period)?.[0] ?? "all";
  const state = STATES.find((p) => p[0] === sp.state)?.[0] ?? "all";
  const now = new Date();
  const { thisMonth, lastMonth } = monthStarts(now);

  const rows = await db
    .select({
      l: leads,
      st: statuses,
      owner: teamMembers.name,
      ownerId: teamMembers.id,
      teamId: teamMembers.teamId,
      partner: sql<string | null>`coalesce(${partners.company}, ${partners.name})`,
      paid: sql<number>`(select coalesce(sum(amount_paise), 0) from payments p where p.lead_id = ${leads.id})::bigint`,
      app: sql<{ course: string; university: string; intake: string | null; enrollment_no: string | null; admitted_at: string | null } | null>`(
        select json_build_object('course', a.course, 'university', a.university, 'intake', a.intake, 'enrollment_no', a.enrollment_no, 'admitted_at', a.admitted_at)
        from applications a where a.lead_id = ${leads.id} and a.status = 'accepted' order by a.admitted_at desc nulls last limit 1)`,
      // The first move into an admitted stage: when, and who made it.
      admittedMove: sql<{ at: string; by: string | null } | null>`(
        select json_build_object('at', ac.created_at, 'by', m.name)
        from activities ac left join team_members m on m.id = ac.actor_id
        where ac.lead_id = ${leads.id} and ac.type = 'status_change'
          and ac.meta->>'to' in (select key from statuses where is_admitted)
        order by ac.created_at asc limit 1)`,
      enrolledAt: sql<string | null>`(
        select min(ac.created_at) from activities ac
        where ac.lead_id = ${leads.id} and ac.type = 'status_change'
          and ac.meta->>'to' in (select key from statuses where is_enrolled))`,
    })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .leftJoin(teamMembers, eq(teamMembers.id, leads.ownerId))
    .leftJoin(partners, eq(partners.id, leads.partnerId))
    .where(and(eq(statuses.isAdmitted, true), scope, q ? sql`(${leads.name} ilike ${`%${q}%`} or ${leads.phone} like ${`%${q.replace(/\D/g, "") || "x"}%`})` : undefined))
    .limit(3000);

  const teamList = seesTeam ? await db.select({ id: teams.id, name: teams.name }).from(teams).orderBy(asc(teams.name)) : [];

  const all = rows
    .map((r) => {
      // Admission day: the date on the confirmed application, else the day the stage moved.
      const admittedOn = r.app?.admitted_at ? new Date(r.app.admitted_at) : r.admittedMove ? new Date(r.admittedMove.at) : r.l.stageChangedAt;
      const paid = Number(r.paid);
      const fee = r.l.feeTotalPaise;
      return { ...r, paid, admittedOn, balance: fee ? Math.max(0, fee - paid) : null };
    })
    .sort((a, b) => (b.admittedOn?.getTime() ?? 0) - (a.admittedOn?.getTime() ?? 0));

  const inPeriod = (d: Date | null) =>
    period === "all" ||
    (!!d && (period === "month" ? d >= thisMonth : period === "last" ? d >= lastMonth && d < thisMonth : d.getTime() >= now.getTime() - 90 * 86_400_000));
  const list = all.filter(
    (r) =>
      inPeriod(r.admittedOn) &&
      (state === "all" || (state === "enrolled" ? r.st.isEnrolled : !r.st.isEnrolled)) &&
      (!sp.who || r.ownerId === sp.who) &&
      (!sp.team || r.teamId === sp.team) &&
      (sp.due !== "1" || (r.balance ?? 0) > 0),
  );

  const thisMonthCount = all.filter((r) => r.admittedOn && r.admittedOn >= thisMonth).length;
  const waiting = list.filter((r) => !r.st.isEnrolled).length;
  const enrolled = list.length - waiting;
  const collected = list.reduce((a, r) => a + r.paid, 0);
  const due = list.reduce((a, r) => a + (r.balance ?? 0), 0);

  // Per counsellor, for owners and team leaders.
  const byPerson = new Map<string, { name: string; n: number; enrolled: number; paid: number; due: number }>();
  for (const r of list) {
    const k = r.ownerId ?? "none";
    const x = byPerson.get(k) ?? { name: r.owner ?? "Not assigned", n: 0, enrolled: 0, paid: 0, due: 0 };
    x.n++;
    if (r.st.isEnrolled) x.enrolled++;
    x.paid += r.paid;
    x.due += r.balance ?? 0;
    byPerson.set(k, x);
  }
  const people = [...new Map(all.filter((r) => r.ownerId).map((r) => [r.ownerId!, r.owner ?? ""])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const qs = (patch: Partial<Sp>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) p.set(k, String(v));
    const s = p.toString();
    return s ? `/admissions?${s}` : "/admissions";
  };

  return (
    <>
      <PageHeader
        title={seesTeam ? "Admissions" : "My Admissions"}
        description={seesTeam ? "Every student who took admission: who brought them in, whether they have enrolled, and fees left." : "Your students who took admission, whether they have enrolled, and fees left."}
      >
        {seesTeam ? (
          <Button asChild size="sm" variant="outline">
            <Link href="/applications">
              <FileText /> Applications in progress
            </Link>
          </Button>
        ) : null}
      </PageHeader>

      <section aria-label="Admission numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Admissions this month" value={thisMonthCount} icon={CalendarCheck} hue={155} href={qs({ period: "month" })} />
        <Kpi label="Waiting to enrol" value={waiting} icon={Hourglass} hue={60} href={qs({ state: "waiting" })} tone={waiting ? "alert" : undefined} />
        <Kpi label="Enrolled" value={enrolled} icon={School} hue={282} href={qs({ state: "enrolled" })} />
        <Kpi label="Fees collected" value={rupees(collected)} icon={Wallet} hue={235} />
        <Kpi label="Fees still due" value={rupees(due)} icon={BadgeIndianRupee} hue={30} href={qs({ due: "1" })} />
      </section>

      <form method="get" action="/admissions" className="flex flex-wrap items-center gap-2" aria-label="Filter admissions">
        <input name="q" defaultValue={q} placeholder="Search name or mobile" className="h-9 w-56 rounded-md border bg-card px-3 text-sm" aria-label="Search" />
        <select name="period" defaultValue={period} className="h-9 rounded-md border bg-card px-2 text-sm" aria-label="Admitted when">
          {PERIODS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <select name="state" defaultValue={state} className="h-9 rounded-md border bg-card px-2 text-sm" aria-label="Enrolment">
          {STATES.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        {seesTeam ? (
          <select name="who" defaultValue={sp.who ?? ""} className="h-9 rounded-md border bg-card px-2 text-sm" aria-label="Counsellor">
            <option value="">Every counsellor</option>
            {people.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        ) : null}
        {teamList.length ? (
          <select name="team" defaultValue={sp.team ?? ""} className="h-9 rounded-md border bg-card px-2 text-sm" aria-label="Team">
            <option value="">Every team</option>
            {teamList.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        ) : null}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="due" value="1" defaultChecked={sp.due === "1"} className="accent-[var(--primary)]" /> Fees due
        </label>
        <button className="h-9 rounded-md border bg-card px-3 text-sm font-medium hover:bg-accent">Apply</button>
        {Object.values(sp).some(Boolean) ? (
          <Link href="/admissions" className="text-sm text-muted-foreground underline">
            Clear
          </Link>
        ) : null}
      </form>

      {seesTeam && byPerson.size > 1 ? (
        <section aria-labelledby="by-h" className="rounded-xl border bg-card p-4 shadow-card">
          <h2 id="by-h" className="mb-2 text-base">
            By counsellor
          </h2>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Counsellor</TableHead>
                  <TableHead className="text-right">Admissions</TableHead>
                  <TableHead className="text-right">Enrolled</TableHead>
                  <TableHead className="text-right">Waiting</TableHead>
                  <TableHead className="text-right">Fees collected</TableHead>
                  <TableHead className="text-right">Fees due</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...byPerson.entries()]
                  .sort((a, b) => b[1].n - a[1].n)
                  .map(([id, x]) => (
                    <TableRow key={id}>
                      <TableCell>
                        {id === "none" ? (
                          <span className="text-warning">Not assigned</span>
                        ) : (
                          <Link href={qs({ who: id })} className="flex items-center gap-2 font-medium hover:underline">
                            <PersonAvatar name={x.name} size={24} /> {x.name}
                          </Link>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular font-semibold">{x.n}</TableCell>
                      <TableCell className="text-right tabular">{x.enrolled}</TableCell>
                      <TableCell className="text-right tabular">{x.n - x.enrolled}</TableCell>
                      <TableCell className="text-right tabular">{rupees(x.paid)}</TableCell>
                      <TableCell className={cn("text-right tabular", x.due && "font-medium text-warning")}>{rupees(x.due)}</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}

      {list.length ? (
        <div className="overflow-x-auto rounded-xl border bg-card shadow-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Student</TableHead>
                <TableHead>Course</TableHead>
                <TableHead>Admitted</TableHead>
                <TableHead>Enrolment</TableHead>
                <TableHead>Counsellor</TableHead>
                <TableHead className="text-right">Fee</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Due</TableHead>
                {seesTeam ? <TableHead>Partner</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map(({ l, st, owner, partner, paid, balance, app, admittedOn, admittedMove, enrolledAt }) => (
                <TableRow key={l.id}>
                  <TableCell>
                    <Link href={`/leads/${l.id}`} className="flex items-center gap-2 font-medium hover:underline">
                      <PersonAvatar name={l.name} size={26} /> {l.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-sm">
                    {app ? `${app.course}, ${app.university}` : [l.course, l.university].filter(Boolean).join(", ") || "–"}
                    {app?.intake ? <span className="block text-xs text-muted-foreground">{app.intake}</span> : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm">
                    {admittedOn ? fmtDay(admittedOn) : "–"}
                    {admittedMove?.by && admittedMove.by !== owner ? <span className="block text-xs text-muted-foreground">marked by {admittedMove.by}</span> : null}
                  </TableCell>
                  <TableCell className="text-sm">
                    {st.isEnrolled ? (
                      <StagePill stageKey={st.key} label="Enrolled" tone={st.tone} />
                    ) : (
                      <span className="inline-flex rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-foreground">Not enrolled yet</span>
                    )}
                    {st.isEnrolled && enrolledAt ? <span className="mt-0.5 block text-xs text-muted-foreground">{fmtDay(new Date(enrolledAt))}</span> : null}
                    {app?.enrollment_no ? <span className="block text-xs text-muted-foreground">No. {app.enrollment_no}</span> : null}
                  </TableCell>
                  <TableCell className="text-sm">{owner ?? <span className="text-warning">Not assigned</span>}</TableCell>
                  <TableCell className="text-right tabular">{l.feeTotalPaise ? rupees(l.feeTotalPaise) : "–"}</TableCell>
                  <TableCell className="text-right tabular">{paid ? rupees(paid) : "–"}</TableCell>
                  <TableCell className={cn("text-right tabular", balance ? "font-semibold text-warning" : "text-muted-foreground")}>{balance === null ? "–" : balance ? rupees(balance) : "Paid"}</TableCell>
                  {seesTeam ? <TableCell className="text-sm">{partner ?? "–"}</TableCell> : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <EmptyState title={all.length ? "No one matches these filters" : "No admissions yet"} icon={GraduationCap}>
          {all.length ? "Try Any time, or clear the filters." : "A student appears here as soon as their admission is confirmed on their page."}
        </EmptyState>
      )}
    </>
  );
}
