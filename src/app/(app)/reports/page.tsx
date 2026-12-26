import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { PageHeader } from "@/components/common/bits";
import { NativeSelect } from "@/components/common/NativeSelect";
import { RangeBar } from "@/components/common/RangeBar";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { visibleOwners } from "@/lib/leadActions";
import { leads, statuses, teamMembers, teams } from "@/db/schema";
import { pct, readRange, rupees } from "@/lib/server/analytics";
import { applicationSummary, callingSummary, leadAgeing, partnerFinance, taskSummary, teamComparison } from "@/lib/reportsMore";
import { requirePerm } from "@/lib/server/session";
import { can, ROLE_LABEL } from "@/lib/permissions";
import { monthKey, monthLabel, monthProgress, pctOf } from "@/lib/targets";
import { TargetsEditor } from "@/components/reports/TargetsEditor";
import { PersonAvatar, SectionTitle } from "@/components/common/visual";
import { attendanceReport, clock, employeeReport, type EmployeeRow as P } from "@/lib/reports";
import { cn } from "@/lib/utils";
import { Download } from "lucide-react";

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

  // Monthly targets against what each person achieved, best first.
  const month = monthKey();
  const progress = await monthProgress(db, month, rows.map((x) => x.id));
  const board = progress
    .map((p) => ({ ...p, name: rows.find((x) => x.id === p.memberId)?.name ?? "" }))
    .sort((a, b) => (pctOf(b.admissions, b.admissionsTarget) ?? -1) - (pctOf(a.admissions, a.admissionsTarget) ?? -1) || b.admissions - a.admissions);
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

  const dl = new URLSearchParams(Object.entries({ range: sp.range, from: sp.from, to: sp.to, team: teamId }).filter((e): e is [string, string] => !!e[1]));

  return (
    <>
      <PageHeader title="Reports & Analytics" description="Employee performance for the period. Campaign, course, city and session results are on Campaigns.">
        <RangeBar path="/reports" current={r.key} keep={{ team: teamId || undefined }} />
        <Button asChild size="sm" variant="outline">
          <a href={`/api/reports/export?${dl}`} download>
            <Download /> Download
          </a>
        </Button>
      </PageHeader>
      {allTeams.length ? (
        <form method="get" className="flex items-center gap-2">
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
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Employee</TableHead>
              <TableHead className="text-right">Leads assigned</TableHead>
              <TableHead className="text-right">Contacted</TableHead>
              <TableHead className="text-right">Calls made</TableHead>
              <TableHead className="text-right">Conversations</TableHead>
              <TableHead className="text-right">Follow-ups done</TableHead>
              <TableHead className="text-right">Follow-ups overdue now</TableHead>
              <TableHead className="text-right">Late first calls</TableHead>
              <TableHead className="text-right">Typical first call</TableHead>
              <TableHead className="text-right">Applications</TableHead>
              <TableHead className="text-right">Admissions</TableHead>
              <TableHead className="text-right">Conversion</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((x) => (
              <TableRow key={x.id}>
                <TableCell>
                  <p className="font-medium">{x.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {ROLE_LABEL[x.role]}
                    {x.team ? `, ${x.team}` : ""}
                  </p>
                </TableCell>
                <TableCell className="text-right tabular">{x.assigned}</TableCell>
                <TableCell className="text-right tabular">{pct(x.contacted, x.assigned)}</TableCell>
                <TableCell className="text-right tabular">{x.calls}</TableCell>
                <TableCell className="text-right tabular">{x.spoke}</TableCell>
                <TableCell className="text-right tabular">{x.followups}</TableCell>
                <TableCell className={`text-right tabular ${x.missed ? "font-medium text-destructive" : ""}`}>{x.missed}</TableCell>
                <TableCell className={`text-right tabular ${x.late ? "font-medium text-destructive" : ""}`}>{x.late}</TableCell>
                <TableCell className="text-right tabular">{x.first_min == null ? "–" : `${Math.round(Number(x.first_min))} min`}</TableCell>
                <TableCell className="text-right tabular">{x.applied}</TableCell>
                <TableCell className="text-right tabular font-medium">{x.admitted}</TableCell>
                <TableCell className="text-right tabular">{pct(x.admitted, x.assigned)}</TableCell>
              </TableRow>
            ))}
            {rows.length ? (
              <TableRow className="bg-muted/50 font-medium">
                <TableCell>Total</TableCell>
                <TableCell className="text-right tabular">{sum("assigned")}</TableCell>
                <TableCell className="text-right tabular">{pct(sum("contacted"), sum("assigned"))}</TableCell>
                <TableCell className="text-right tabular">{sum("calls")}</TableCell>
                <TableCell className="text-right tabular">{sum("spoke")}</TableCell>
                <TableCell className="text-right tabular">{sum("followups")}</TableCell>
                <TableCell className="text-right tabular">{sum("missed")}</TableCell>
                <TableCell className="text-right tabular">{sum("late")}</TableCell>
                <TableCell />
                <TableCell className="text-right tabular">{sum("applied")}</TableCell>
                <TableCell className="text-right tabular">{sum("admitted")}</TableCell>
                <TableCell className="text-right tabular">{pct(sum("admitted"), sum("assigned"))}</TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        {rows.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">No one to show.</p> : null}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border bg-card p-4 shadow-card" aria-label="Targets">
          <SectionTitle title={`Targets, ${monthLabel(month)}`}>
            {setsTargets ? (
              <TargetsEditor
                month={month}
                label={monthLabel(month)}
                rows={progress.map((p) => ({ memberId: p.memberId, name: rows.find((x) => x.id === p.memberId)?.name ?? "", admissions: p.admissionsTarget, calls: p.callsTarget, dailyCalls: p.dailyCallsTarget, dailyFollowUps: p.dailyFollowUpsTarget, applications: p.applicationsTarget }))}
              />
            ) : null}
          </SectionTitle>
          {board.some((b) => b.admissionsTarget || b.callsTarget) ? (
            <ol className="mt-3 flex flex-col gap-3">
              {board
                .filter((b) => b.admissionsTarget || b.callsTarget)
                .map((b, i) => {
                  const p = pctOf(b.admissions, b.admissionsTarget);
                  return (
                    <li key={b.memberId} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm">
                      <span className="text-xs font-semibold text-muted-foreground tabular">{i + 1}</span>
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <PersonAvatar name={b.name} size={22} />
                        <span className="truncate">{b.name}</span>
                      </span>
                      <span className="text-xs tabular">
                        {b.admissionsTarget ? (
                          <>
                            <b>{b.admissions}</b>/{b.admissionsTarget} admissions
                          </>
                        ) : null}
                        {b.admissionsTarget && b.callsTarget ? ", " : ""}
                        {b.callsTarget ? (
                          <>
                            <b>{b.calls}</b>/{b.callsTarget} calls
                          </>
                        ) : null}
                      </span>
                      <span className="col-span-2 col-start-2 h-1.5 overflow-hidden rounded-full bg-muted">
                        <span className="block h-full rounded-full bg-brand" style={{ width: `${p ?? pctOf(b.calls, b.callsTarget) ?? 0}%` }} />
                      </span>
                    </li>
                  );
                })}
            </ol>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">{setsTargets ? "No targets yet. Set monthly admission and call targets for each person." : "No targets set for this month."}</p>
          )}
        </section>

        <section className="rounded-xl border bg-card p-4 shadow-card" aria-label="Why leads were lost">
          <SectionTitle title="Why leads were lost" count={lostTotal}>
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

      <section className="rounded-xl border bg-card p-4 shadow-card" aria-label="Attendance">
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

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border bg-card p-4 shadow-card" aria-label="Calling">
          <SectionTitle title="Calling" />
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

      <p className="text-xs text-muted-foreground">
        Applications and admissions count students who reached that stage in the period. Follow-ups done counts logged calls and WhatsApp
        messages. Typical first call is the median time from assignment to the first logged call.
      </p>
    </>
  );
}
