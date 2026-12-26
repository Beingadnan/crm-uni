import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { PageHeader } from "@/components/common/bits";
import { NativeSelect } from "@/components/common/NativeSelect";
import { RangeBar } from "@/components/common/RangeBar";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { visibleOwners } from "@/lib/leadActions";
import { leads, statuses, teamMembers, teams } from "@/db/schema";
import { funnelBy, pct, readRange, rupees, scopeSql, type Funnel } from "@/lib/server/analytics";
import { applicationSummary, callingSummary, leadAgeing, partnerFinance, taskSummary, teamComparison } from "@/lib/reportsMore";
import { requirePerm } from "@/lib/server/session";
import { can, ROLE_LABEL } from "@/lib/permissions";
import { monthKey, monthLabel, monthProgress, pctOf } from "@/lib/targets";
import { TargetsEditor } from "@/components/reports/TargetsEditor";
import { PersonAvatar, SectionTitle } from "@/components/common/visual";
import { attendanceReport, clock, employeeReport, type EmployeeRow as P } from "@/lib/reports";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Download, GraduationCap, Inbox, Megaphone, PhoneCall, Percent, Send } from "lucide-react";
import { Kpi } from "@/components/common/visual";
import { sourceLabel } from "@/lib/intake";
import { seesSource } from "@/lib/sourceAccess";
import type { LeadSource } from "@/db/schema";

export const metadata = { title: "Reports & Analytics" };

export default async function Reports({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string; team?: string }> }) {
  const { me, db } = await requirePerm("reports.view");
  const sp = await searchParams;
  const r = readRange(sp);
  const owners = await visibleOwners(db, me);
  const allTeams = await db.select().from(teams).orderBy(asc(teams.name));
  const teamId = sp.team && allTeams.some((t) => t.id === sp.team) ? sp.team : "";
  const rows = await employeeReport(db, owners, r, teamId);
  const shifts = rows.length ? await db.select({ id: teamMembers.id, workStart: teamMembers.workStart }).from(teamMembers).where(inArray(teamMembers.id, rows.map((x) => x.id))) : [];
  const attendance = await attendanceReport(db, shifts, r);
  const sum = (k: keyof P) => rows.reduce((a, x) => a + Number(x[k] ?? 0), 0);

  // Monthly targets against what each person achieved.
  const month = monthKey();
  const progress = await monthProgress(db, month, rows.map((x) => x.id));
  const setsTargets = can(me, "leads.assign");

  // Why leads closed in the period, among the people shown.
  const ownerFilter = owners === "all" ? undefined : owners.length ? inArray(leads.ownerId, owners) : sql`false`;
  const lost = await db
    .select({ reason: leads.closeReason, n: sql<number>`count(*)::int` })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(and(eq(statuses.isClosed, true), eq(statuses.isAdmitted, false), eq(statuses.isJunk, false), gte(leads.stageChangedAt, r.from), lt(leads.stageChangedAt, r.to), ownerFilter))
    .groupBy(leads.closeReason)
    .orderBy(desc(sql`count(*)`));
  const lostTotal = lost.reduce((a, x) => a + x.n, 0);
  const lostMax = Math.max(1, ...lost.map((x) => x.n));

  const owner = owners === "all";
  const [calling, ageing, appsByUni, taskStats, teamRows, finance] = await Promise.all([
    callingSummary(db, owners, r),
    leadAgeing(db, owners),
    applicationSummary(db, owners, r),
    taskSummary(db, owners, r),
    owner && allTeams.length > 1 ? teamComparison(db, r) : Promise.resolve([]),
    can(me, "partners.view") || can(me, "payments.manage") ? partnerFinance(db, r) : Promise.resolve(null),
  ]);
  const ageingRows: [string, number][] = [
    ["Under 1 day", ageing.d0],
    ["1 to 3 days", ageing.d1],
    ["4 to 7 days", ageing.d4],
    ["8 to 15 days", ageing.d8],
    ["16 to 30 days", ageing.d16],
    ["Over 30 days", ageing.d31],
  ];
  const ageMax = Math.max(1, ...ageingRows.map((x) => x[1]));


  // Students who enquired in the period, and how far they got: this period against the one before.
  const scope = await scopeSql(db, me);
  const inTeam = teamId ? sql`l.owner_id in (select id from team_members where team_id = ${teamId}::uuid)` : undefined;
  const span = r.to.getTime() - r.from.getTime();
  const prevFrom = new Date(r.from.getTime() - span);
  const [[cur], [prev], bySource] = await Promise.all([
    funnelBy(db, sql`'all'`, r.from, r.to, scope, inTeam),
    funnelBy(db, sql`'all'`, prevFrom, r.from, scope, inTeam),
    seesSource(me) ? funnelBy(db, sql`l.source::text`, r.from, r.to, scope, inTeam) : Promise.resolve([] as Funnel[]),
  ]);
  const zero: Funnel = { key: "", leads: 0, enquiries: 0, valid: 0, contacted: 0, qualified: 0, applied: 0, admitted: 0, enrolled: 0, junk: 0 };
  const c = cur ?? zero;
  const p = prev ?? zero;
  const steps: [string, number][] = [
    ["Enquired", c.leads],
    ["Reached on the phone", c.contacted],
    ["Interested", c.qualified],
    ["Applied", c.applied],
    ["Admitted", c.admitted],
  ];
  // The step that loses the most students, to look at first.
  const drops = steps.slice(1).map(([label, n], i) => ({ label, lost: steps[i][1] - n, from: steps[i][1] }));
  const worst = drops.filter((d) => d.from > 0).sort((a, b) => b.lost / b.from - a.lost / a.from)[0];
  const sources = bySource.filter((s) => s.leads > 0).sort((a, b) => b.admitted - a.admitted || b.leads - a.leads);
  const ranked = [...rows].sort((a, b) => b.admitted - a.admitted || b.applied - a.applied || b.assigned - a.assigned);
  const targetOf = new Map(progress.map((x) => [x.memberId, x]));

  const dl = new URLSearchParams(Object.entries({ range: sp.range, from: sp.from, to: sp.to, team: teamId }).filter((e): e is [string, string] => !!e[1]));
  const vs = `vs previous ${r.key === "custom" ? "period" : r.label.toLowerCase().replace(/^this /, "")}`;

  return (
    <>
      <PageHeader title="Reports & Analytics" description={`${r.label}: how many students came in, how far they got, and how each counsellor did.`}>
        <RangeBar path="/reports" current={r.key} keep={{ team: teamId || undefined }} />
        {can(me, "campaigns.view") && can(me, "leads.view_source") ? (
          <Button asChild size="sm" variant="outline">
            <Link href="/campaigns">
              <Megaphone /> Campaigns
            </Link>
          </Button>
        ) : null}
        <Button asChild size="sm" variant="outline">
          <a href={`/api/reports/export?${dl}`} download>
            <Download /> Download
          </a>
        </Button>
      </PageHeader>
      {allTeams.length > 1 ? (
        <form method="get" className="-mt-2 flex items-center gap-2">
          {sp.range ? <input type="hidden" name="range" value={sp.range} /> : null}
          <NativeSelect name="team" defaultValue={teamId} className="w-56" aria-label="Team">
            <option value="">All teams</option>
            {allTeams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.branch ? ` (${t.branch})` : ""}
              </option>
            ))}
          </NativeSelect>
          <Button size="sm" variant="outline">
            Show
          </Button>
        </form>
      ) : null}

      <section aria-label="How we did" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="New enquiries" value={c.leads.toLocaleString("en-IN")} icon={Inbox} hue={250} delta={<Change now={c.leads} before={p.leads} />} hint={vs} href="/leads?view=all" />
        <Kpi label="Reached on the phone" value={pct(c.contacted, c.leads)} icon={PhoneCall} hue={200} hint={`${c.contacted} of ${c.leads} students`} />
        <Kpi label="Applied" value={c.applied.toLocaleString("en-IN")} icon={Send} hue={60} delta={<Change now={c.applied} before={p.applied} />} hint={vs} />
        <Kpi label="Admissions" value={c.admitted.toLocaleString("en-IN")} icon={GraduationCap} hue={150} delta={<Change now={c.admitted} before={p.admitted} />} hint={vs} href="/admissions" />
        <Kpi label="Enquiry to admission" value={pct(c.admitted, c.leads)} icon={Percent} hue={300} hint={`previous ${pct(p.admitted, p.leads)}`} />
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className="rounded-xl border bg-card p-4 shadow-card" aria-labelledby="funnel-h">
          <h2 id="funnel-h" className="text-base">Where students drop off</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Students who enquired in this period, and how far they have got so far.</p>
          {c.leads ? (
            <ol className="mt-4 flex flex-col gap-3">
              {steps.map(([label, n], i) => {
                const kept = i === 0 ? null : steps[i - 1][1] ? Math.round((n / steps[i - 1][1]) * 100) : 0;
                const isWorst = worst && worst.label === label && worst.lost > 0;
                return (
                  <li key={label} className="grid grid-cols-[10.5rem_minmax(0,1fr)_3rem] items-center gap-3 text-sm">
                    <span className="min-w-0">
                      <span className="block truncate">{label}</span>
                      {kept !== null ? <span className={cn("block text-xs text-muted-foreground", isWorst && "font-medium text-destructive")}>{kept}% of the step before</span> : null}
                    </span>
                    <span className="h-6 overflow-hidden rounded-md bg-muted">
                      <span className={cn("flex h-full items-center rounded-md px-2 text-xs font-medium text-white", isWorst ? "bg-destructive" : "bg-chart-1")} style={{ width: `${Math.max(2, (n / c.leads) * 100)}%` }}>
                      </span>
                    </span>
                    <span className="text-right font-semibold tabular">{n}</span>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">No enquiries in this period.</p>
          )}
          {worst && worst.lost > 0 ? (
            <p className="mt-4 rounded-lg bg-danger-soft px-3 py-2 text-sm">
              Biggest drop: <b>{worst.lost}</b> of {worst.from} students did not get to <b>{worst.label.toLowerCase()}</b>. Start there.
            </p>
          ) : null}
        </section>
        <section className="rounded-xl border bg-card p-4 shadow-card" aria-label="Why leads were lost">
          <SectionTitle title="Why we lost them" count={lostTotal}>
            <span className="text-xs text-muted-foreground">closed in this period</span>
          </SectionTitle>
          {lost.length ? (
            <ul className="mt-3 flex flex-col gap-2.5">
              {lost.map((x) => (
                <li key={x.reason ?? "none"}>
                  <a
                    href={x.reason ? `/leads?reason=${encodeURIComponent(x.reason)}` : undefined}
                    className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm"
                  >
                    <span className={x.reason ? "truncate group-hover:underline" : "truncate text-muted-foreground"}>{x.reason ?? "No reason given"}</span>
                    <span className="text-xs font-semibold tabular">
                      {x.n} <span className="font-normal text-muted-foreground">({pct(x.n, lostTotal)})</span>
                    </span>
                    <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted">
                      <span className="block h-full rounded-full bg-destructive/70" style={{ width: `${(x.n / lostMax) * 100}%` }} />
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">No leads closed in this period.</p>
          )}
        </section>
            </div>

      <section className="rounded-xl border bg-card p-4 shadow-card" aria-labelledby="people-h">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="people-h" className="text-base">How each counsellor is doing</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Best results first. Target bars are for {monthLabel(month)}. Click a name for their full page.</p>
          </div>
          {setsTargets ? (
              <TargetsEditor
                month={month}
                label={monthLabel(month)}
                rows={progress.map((p) => ({ memberId: p.memberId, name: rows.find((x) => x.id === p.memberId)?.name ?? "", admissions: p.admissionsTarget, calls: p.callsTarget, dailyCalls: p.dailyCallsTarget, dailyFollowUps: p.dailyFollowUpsTarget, applications: p.applicationsTarget }))}
              />
            ) : null}
        </div>
        <div className="mt-3 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Counsellor</TableHead>
                <TableHead className="text-right">Leads given</TableHead>
                <TableHead className="text-right">Reached</TableHead>
                <TableHead className="text-right">Typical first call</TableHead>
                <TableHead className="text-right">Conversations</TableHead>
                <TableHead className="text-right">Overdue now</TableHead>
                <TableHead className="text-right">Applied</TableHead>
                <TableHead>Admissions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ranked.map((x) => {
                const t = targetOf.get(x.id);
                const goal = t?.admissionsTarget ?? 0;
                const slow = x.first_min != null && Number(x.first_min) > 30;
                return (
                  <TableRow key={x.id}>
                    <TableCell>
                      <Link href={`/employees/${x.id}`} className="flex items-center gap-2 hover:underline">
                        <PersonAvatar name={x.name} size={26} />
                        <span>
                          <span className="block font-medium">{x.name}</span>
                          <span className="block text-xs text-muted-foreground">
                            {ROLE_LABEL[x.role]}
                            {x.team ? `, ${x.team}` : ""}
                          </span>
                        </span>
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular">{x.assigned}</TableCell>
                    <TableCell className="text-right tabular">{pct(x.contacted, x.assigned)}</TableCell>
                    <TableCell className={cn("text-right tabular", slow && "text-destructive")}>{x.first_min == null ? "–" : waitText(Number(x.first_min))}</TableCell>
                    <TableCell className="text-right tabular">{x.spoke}</TableCell>
                    <TableCell className={cn("text-right tabular", x.missed && "font-medium text-destructive")}>{x.missed}</TableCell>
                    <TableCell className="text-right tabular">{x.applied}</TableCell>
                    <TableCell className="min-w-36">
                      <span className="flex items-baseline gap-1 tabular">
                        <b>{x.admitted}</b>
                        {goal ? <span className="text-xs text-muted-foreground">of {goal} this month</span> : <span className="text-xs text-muted-foreground">({pct(x.admitted, x.assigned)})</span>}
                      </span>
                      {goal ? (
                        <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted">
                          <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.min(100, pctOf(t?.admissions ?? 0, goal) ?? 0)}%` }} />
                        </span>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
              {rows.length ? (
                <TableRow className="bg-muted/50 font-medium">
                  <TableCell>Everyone</TableCell>
                  <TableCell className="text-right tabular">{sum("assigned")}</TableCell>
                  <TableCell className="text-right tabular">{pct(sum("contacted"), sum("assigned"))}</TableCell>
                  <TableCell />
                  <TableCell className="text-right tabular">{sum("spoke")}</TableCell>
                  <TableCell className="text-right tabular">{sum("missed")}</TableCell>
                  <TableCell className="text-right tabular">{sum("applied")}</TableCell>
                  <TableCell className="tabular">{sum("admitted")}</TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          {rows.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">No counsellors to show yet.</p> : null}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Typical first call is the middle time from getting a lead to the first logged call (red over 30 min). Applied and Admissions count students who reached that stage in the period.</p>
      </section>

      {sources.length ? (
        <section className="rounded-xl border bg-card p-4 shadow-card" aria-labelledby="src-h">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="src-h" className="text-base">Where admissions come from</h2>
            {can(me, "campaigns.view") ? (
              <Link href="/campaigns" className="text-sm font-medium underline underline-offset-2">
                Campaign, course and city detail
              </Link>
            ) : null}
          </div>
          <div className="mt-3 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Source</TableHead>
                  <TableHead className="text-right">Enquiries</TableHead>
                  <TableHead className="text-right">Junk</TableHead>
                  <TableHead className="text-right">Reached</TableHead>
                  <TableHead className="text-right">Applied</TableHead>
                  <TableHead className="text-right">Admissions</TableHead>
                  <TableHead className="text-right">Enquiry to admission</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sources.map((s) => (
                  <TableRow key={s.key}>
                    <TableCell className="font-medium">
                      <Link href={`/leads?view=all&source=${encodeURIComponent(s.key)}`} className="hover:underline">
                        {sourceLabel(s.key as LeadSource)}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular">{s.leads}</TableCell>
                    <TableCell className={cn("text-right tabular", s.junk && "text-muted-foreground")}>{s.junk ? pct(s.junk, s.leads) : "–"}</TableCell>
                    <TableCell className="text-right tabular">{pct(s.contacted, s.leads)}</TableCell>
                    <TableCell className="text-right tabular">{s.applied}</TableCell>
                    <TableCell className="text-right font-semibold tabular">{s.admitted}</TableCell>
                    <TableCell className="text-right tabular">{pct(s.admitted, s.leads)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="habits-h" className="flex flex-col gap-3">
        <h2 id="habits-h" className="text-base">Is the team working well?</h2>
        <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border bg-card p-4 shadow-card" aria-label="Calling">
          <SectionTitle title="Calls in this period" />
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-3">
            {[
              ["Call attempts", calling.attempts],
              ["Conversations", calling.spoke],
              ["No answer", calling.no_answer],
              ["Busy", calling.busy],
              ["Switched off", calling.switched_off],
              ["Wrong number", calling.wrong],
              ["Students called", calling.students],
              ["Attempts per student", calling.students ? (calling.attempts / calling.students).toFixed(1) : "–"],
              ["Help requests", calling.help],
            ].map(([k, v]) => (
              <div key={k as string} className="flex justify-between gap-2">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="font-semibold tabular">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">From calls logged in the CRM. A logged attempt is not proof of a call, and call length is only what was typed in.</p>
        </section>

        <section className="rounded-xl border bg-card p-4 shadow-card" aria-label="Lead ageing">
          <SectionTitle title="Open leads by time in their stage" />
          <ol className="mt-3 flex flex-col gap-2">
            {ageingRows.map(([k, n], i) => (
              <li key={k} className="grid grid-cols-[7rem_minmax(0,1fr)_2.5rem] items-center gap-3 text-sm">
                <span className="text-muted-foreground">{k}</span>
                <span className="h-2 overflow-hidden rounded-full bg-muted">
                  <span className={cn("block h-full rounded-full", i >= 3 ? "bg-destructive" : "bg-chart-1")} style={{ width: `${(n / ageMax) * 100}%` }} />
                </span>
                <span className="text-right font-medium tabular">{n}</span>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs text-muted-foreground">Right now, not for the period. Leads sitting 8+ days in one stage may be getting neglected.</p>
        </section>

        </div>
        <details className="group rounded-xl border bg-card shadow-card">
          <summary className="cursor-pointer list-none px-4 py-3 text-sm font-medium">
            Attendance: start and finish times, late starts, breaks <span className="text-muted-foreground group-open:hidden">(show)</span>
          </summary>
          <div className="border-t p-0">
      <section className="p-4" aria-label="Attendance">
        <SectionTitle title="Attendance">
          <span className="text-xs text-muted-foreground">from first and last activity each day; late = 15+ min after shift start</span>
        </SectionTitle>
        <div className="mt-3 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead className="text-right">Days worked</TableHead>
                <TableHead className="text-right">Late starts</TableHead>
                <TableHead className="text-right">Usual start</TableHead>
                <TableHead className="text-right">Usual finish</TableHead>
                <TableHead className="text-right">Active hours</TableHead>
                <TableHead className="text-right">Breaks</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((x) => {
                const a = attendance.get(x.id);
                return (
                  <TableRow key={x.id}>
                    <TableCell>
                      <a href={`/employees/${x.id}`} className="hover:underline">
                        {x.name}
                      </a>
                    </TableCell>
                    <TableCell className="text-right tabular">{a?.days ?? 0}</TableCell>
                    <TableCell className={cn("text-right tabular", a?.late ? "text-destructive" : "")}>{a?.late ?? 0}</TableCell>
                    <TableCell className="text-right tabular">{clock(a?.avgStartMin ?? null)}</TableCell>
                    <TableCell className="text-right tabular">{clock(a?.avgEndMin ?? null)}</TableCell>
                    <TableCell className="text-right tabular">{a?.activeHours ?? 0} h</TableCell>
                    <TableCell className="text-right tabular">{a?.breakMin ? `${a.breakMin} min` : "–"}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </section>

          </div>
        </details>
      </section>

      <details className="group flex flex-col gap-6">
        <summary className="cursor-pointer list-none text-sm font-medium text-muted-foreground hover:text-foreground">
          More reports: applications by university, tasks, teams and partner commission <span className="group-open:hidden">(show)</span>
        </summary>
        <div className="mt-4 flex flex-col gap-6">
          <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border bg-card p-4 shadow-card" aria-label="Applications">
          <SectionTitle title="Applications by university" />
          {appsByUni.length ? (
            <Table className="mt-2">
              <TableHeader>
                <TableRow>
                  <TableHead>University</TableHead>
                  <TableHead className="text-right">Started</TableHead>
                  <TableHead className="text-right">Submitted</TableHead>
                  <TableHead className="text-right">Offers</TableHead>
                  <TableHead className="text-right">Rejected</TableHead>
                  <TableHead className="text-right">Open now</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {appsByUni.map((u) => (
                  <TableRow key={u.university}>
                    <TableCell className="font-medium">{u.university}</TableCell>
                    <TableCell className="text-right tabular">{u.created}</TableCell>
                    <TableCell className="text-right tabular">{u.submitted}</TableCell>
                    <TableCell className="text-right tabular">{u.offers}</TableCell>
                    <TableCell className="text-right tabular">{u.rejected}</TableCell>
                    <TableCell className="text-right tabular">{u.open}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">No applications yet.</p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">One student can have several applications, so these count applications, not students.</p>
        </section>

        <section className="rounded-xl border bg-card p-4 shadow-card" aria-label="Tasks">
          <SectionTitle title="Tasks" />
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
            {[
              ["Created in the period", taskStats.created],
              ["Finished in the period", taskStats.done],
              ["Finished on time", taskStats.done ? `${Math.round((taskStats.on_time / taskStats.done) * 100)}%` : "–"],
              ["Overdue now", taskStats.overdue],
              ["Blocked now", taskStats.blocked],
            ].map(([k, v]) => (
              <div key={k as string} className="flex justify-between gap-2">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="font-semibold tabular">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">Task counts show workload, not how good someone is at counselling.</p>
        </section>
      </div>

      {teamRows.length ? (
        <section className="overflow-x-auto rounded-xl border bg-card p-4 shadow-card" aria-label="Teams">
          <SectionTitle title="Teams compared" />
          <Table className="mt-2">
            <TableHeader>
              <TableRow>
                <TableHead>Team</TableHead>
                <TableHead className="text-right">People</TableHead>
                <TableHead className="text-right">Leads assigned</TableHead>
                <TableHead className="text-right">Contacted</TableHead>
                <TableHead className="text-right">Applications</TableHead>
                <TableHead className="text-right">Admissions</TableHead>
                <TableHead className="text-right">Overdue follow-ups</TableHead>
                <TableHead className="text-right">Late tasks</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {teamRows.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="font-medium">{t.name}</TableCell>
                  <TableCell className="text-right tabular">{t.people}</TableCell>
                  <TableCell className="text-right tabular">{t.assigned}</TableCell>
                  <TableCell className="text-right tabular">{t.assigned ? `${t.contacted} (${pct(t.contacted, t.assigned)})` : "–"}</TableCell>
                  <TableCell className="text-right tabular">{t.applied}</TableCell>
                  <TableCell className="text-right font-semibold tabular">{t.admitted}</TableCell>
                  <TableCell className={cn("text-right tabular", t.overdue && "text-destructive")}>{t.overdue}</TableCell>
                  <TableCell className="text-right tabular">{t.tasks_late}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      ) : null}

      {finance ? (
        <section className="overflow-x-auto rounded-xl border bg-card p-4 shadow-card" aria-label="Partners">
          <SectionTitle title="Partners and commission" />
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground">Waiting for approval</dt>
              <dd className="font-semibold tabular">{rupees(finance.pending)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Approved, still to pay</dt>
              <dd className="font-semibold tabular">{rupees(finance.outstanding)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Failed payments in period</dt>
              <dd className={cn("font-semibold tabular", finance.failed && "text-destructive")}>{finance.failed}</dd>
            </div>
          </dl>
          {finance.partners.some((p) => p.referred || p.pending || p.approved || p.paid) ? (
            <Table className="mt-3">
              <TableHeader>
                <TableRow>
                  <TableHead>Partner</TableHead>
                  <TableHead className="text-right">Referred</TableHead>
                  <TableHead className="text-right">Applied</TableHead>
                  <TableHead className="text-right">Admitted</TableHead>
                  <TableHead className="text-right">Conversion</TableHead>
                  <TableHead className="text-right">To approve</TableHead>
                  <TableHead className="text-right">Approved</TableHead>
                  <TableHead className="text-right">Paid in period</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {finance.partners
                  .filter((p) => p.referred || p.pending || p.approved || p.paid)
                  .map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="font-medium">{p.name}</TableCell>
                      <TableCell className="text-right tabular">{p.referred}</TableCell>
                      <TableCell className="text-right tabular">{p.applied}</TableCell>
                      <TableCell className="text-right tabular">{p.admitted}</TableCell>
                      <TableCell className="text-right tabular">{p.referred ? `${pct(p.admitted, p.referred)} of ${p.referred}` : "–"}</TableCell>
                      <TableCell className="text-right tabular">{p.pending ? rupees(p.pending) : "–"}</TableCell>
                      <TableCell className="text-right tabular">{p.approved ? rupees(p.approved) : "–"}</TableCell>
                      <TableCell className="text-right tabular">{p.paid ? rupees(p.paid) : "–"}</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">No partner students in this period.</p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">Referred, applied and admitted count students referred in the period. Commission money is live, except Paid in period.</p>
        </section>
      ) : null}

        </div>
      </details>
    </>
  );
}

/** "▲ 12%" against the previous period, or nothing when there is nothing to compare. */
function Change({ now, before }: { now: number; before: number }) {
  if (!before && !now) return null;
  if (!before) return <span className="font-medium text-success">new</span>;
  const d = Math.round(((now - before) / before) * 100);
  if (d === 0) return <span>no change</span>;
  const Icon = d > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 font-medium", d > 0 ? "text-success" : "text-destructive")}>
      <Icon className="size-3.5" aria-hidden />
      {Math.abs(d)}%
    </span>
  );
}

/** Minutes as "25 min", "3 h" or "6 days". */
function waitText(min: number) {
  if (min < 60) return `${Math.round(min)} min`;
  if (min < 24 * 60) return `${Math.round(min / 60)} h`;
  const d = Math.round(min / (24 * 60));
  return `${d} day${d === 1 ? "" : "s"}`;
}
