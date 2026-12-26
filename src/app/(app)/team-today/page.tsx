import { AnnouncementBanner } from "@/components/team/AnnouncementBanner";
import { activeFor } from "@/lib/announcements";
import Link from "next/link";
import { and, asc, inArray, isNull, ne, sql } from "drizzle-orm";
import { ChevronLeft, ChevronRight, GraduationCap, PhoneCall, LifeBuoy, PhoneIncoming, TriangleAlert, UserCheck, UserX } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { Kpi, PersonAvatar } from "@/components/common/visual";
import { FlagList, HourBars, PresencePill, talk } from "@/components/team/bits";
import { helpRequests, teamMembers, teams } from "@/db/schema";
import { monthKey, monthProgress } from "@/lib/targets";
import { visibleOwners } from "@/lib/leadActions";
import { dayStats, flagsFor, presenceOf } from "@/lib/monitor";
import { can, ROLE_LABEL } from "@/lib/permissions";
import { AnnounceDialog } from "@/components/team/AnnounceDialog";
import { requirePerm } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";
import { hhmm, istDate } from "@/lib/time";
import { cn } from "@/lib/utils";

export const metadata = { title: "Team Today" };
export const dynamic = "force-dynamic";

const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" });

function readDay(v: string | undefined, now: Date) {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return now;
  const d = new Date(`${v}T12:00:00+05:30`);
  return Number.isNaN(d.getTime()) || d > now ? now : d;
}
const shift = (d: Date, days: number) => istDate(new Date(d.getTime() + days * 86_400_000));

export default async function TeamToday({ searchParams }: { searchParams: Promise<{ day?: string; team?: string }> }) {
  const { me, db } = await requirePerm("reports.view");
  const sp = await searchParams;
  const now = new Date();
  const day = readDay(sp.day, now);
  const isToday = istDate(day) === istDate(now);
  const cfg = await getSettings(db);
  const owners = await visibleOwners(db, me);
  const allTeams = await db.select().from(teams).orderBy(asc(teams.name));
  const canAll = can(me, "settings.manage") || can(me, "team.manage");
  const teamId = sp.team && allTeams.some((t) => t.id === sp.team) ? sp.team : "";

  // Everyone who takes leads, in the part of the team this person looks after.
  let people = await db
    .select()
    .from(teamMembers)
    .where(and(ne(teamMembers.role, "partner"), isNull(teamMembers.deletedAt), owners === "all" ? undefined : inArray(teamMembers.id, owners.length ? owners : ["00000000-0000-0000-0000-000000000000"])))
    .orderBy(asc(teamMembers.name));
  people = people.filter((p) => p.active && (!teamId || p.teamId === teamId));
  const stats = await dayStats(db, people, day, now);
  // People who take leads, plus anyone else who worked on students that day or still holds some.
  people = people.filter((p) => {
    const s = stats.get(p.id)!;
    return p.receivesLeads || s.calls + s.leadsTouched + s.overdueNow + s.uncalledNew > 0;
  });
  const rows = people.map((p) => {
    const s = stats.get(p.id)!;
    const pr = isToday ? presenceOf(p, s, cfg.monitoring, now, cfg.distribution.onlySignedIn ?? true) : { state: "off_shift" as const, mins: 0 };
    const flags = flagsFor(s, isToday ? pr : { state: "off_shift", mins: 0 }, cfg.monitoring).filter((f) => isToday || !/^(Not started|No activity|\d+ (follow-ups|new students))/.test(f.text));
    return { p, s, pr, flags };
  });
  const rank = (r: (typeof rows)[number]) => (r.flags.some((f) => f.level === "red") ? 0 : r.flags.length ? 1 : r.pr.state === "on_leave" || r.pr.state === "off_shift" ? 3 : 2);
  rows.sort((a, b) => rank(a) - rank(b) || b.s.calls - a.s.calls);

  const sum = (k: "calls" | "spoke" | "overdueNow" | "uncalledNew" | "admissions") => rows.reduce((n, r) => n + r.s[k], 0);
  const working = rows.filter((r) => r.pr.state === "active").length;
  const notWorking = rows.filter((r) => r.pr.state === "idle" || r.pr.state === "not_started" || r.pr.state === "signed_out").length;
  const flagged = rows.filter((r) => r.flags.length).length;
  const startHour = Math.min(10, ...people.map((p) => Math.floor(hhmm(p.workStart) / 60)));
  const endHour = Math.max(18, ...people.map((p) => Math.ceil(hhmm(p.workEnd) / 60)));
  // Open help requests and today's call targets, per person.
  const ids = people.map((p) => p.id);
  const helpRows = ids.length
    ? await db
        .select({ id: helpRequests.requesterId, n: sql<number>`count(*)::int`, urgent: sql<number>`count(*) filter (where ${helpRequests.urgent})::int` })
        .from(helpRequests)
        .where(and(inArray(helpRequests.requesterId, ids), ne(helpRequests.status, "resolved")))
        .groupBy(helpRequests.requesterId)
    : [];
  const help = new Map(helpRows.map((h) => [h.id, h]));
  const helpTotal = helpRows.reduce((n, h) => n + h.n, 0);
  const goals = new Map((await monthProgress(db, monthKey(now), ids)).map((g) => [g.memberId, g.dailyCallsTarget]));
  const tasksOverdue = rows.reduce((n, r) => n + r.s.tasksOverdue, 0);
  // One line per team, for the owner looking across teams.
  const leaderIds = allTeams.map((t) => t.leaderId).filter((x): x is string => !!x);
  const leaderName = new Map(leaderIds.length ? (await db.select({ id: teamMembers.id, name: teamMembers.name }).from(teamMembers).where(inArray(teamMembers.id, leaderIds))).map((m) => [m.id, m.name]) : []);
  const teamRows =
    !teamId && allTeams.length > 1
      ? allTeams
          .map((t) => {
            const mine = rows.filter((r) => r.p.teamId === t.id);
            return {
              t,
              leader: t.leaderId ? (leaderName.get(t.leaderId) ?? null) : null,
              people: mine.length,
              working: mine.filter((r) => r.pr.state === "active").length,
              idle: mine.filter((r) => r.pr.state === "idle" || r.pr.state === "not_started" || r.pr.state === "signed_out").length,
              help: mine.reduce((n, r) => n + (help.get(r.p.id)?.n ?? 0), 0),
              uncalled: mine.reduce((n, r) => n + r.s.uncalledNew, 0),
              overdue: mine.reduce((n, r) => n + r.s.overdueNow, 0),
              calls: mine.reduce((n, r) => n + r.s.calls, 0),
            };
          })
          .filter((x) => x.people)
      : [];
  const q = (d: string) => `/team-today?${new URLSearchParams({ day: d, ...(teamId ? { team: teamId } : {}) })}`;

  const notices = await activeFor(db, { id: me.id, teamId: me.teamId ?? null });
  return (
    <>
      <PageHeader title="Team Today" description={`${dayFmt.format(day)}. Who is working, who has not started, and anything that needs a look. From what each person logs in the CRM.`}>
        <div className="flex items-center gap-1">
          <AnnounceDialog everyone={canAll} teams={allTeams.filter((t) => canAll || t.leaderId === me.id).map((t) => ({ id: t.id, name: t.name }))} />
          <Link href={q(shift(day, -1))} className="grid size-8 place-items-center rounded-lg bg-white/15 text-white hover:bg-white/25" aria-label="Previous day">
            <ChevronLeft className="size-4" />
          </Link>
          {!isToday ? (
            <Link href={q(istDate(now))} className="rounded-lg bg-white/15 px-3 py-1.5 text-sm text-white hover:bg-white/25">
              Today
            </Link>
          ) : null}
          {!isToday ? (
            <Link href={q(shift(day, 1))} className="grid size-8 place-items-center rounded-lg bg-white/15 text-white hover:bg-white/25" aria-label="Next day">
              <ChevronRight className="size-4" />
            </Link>
          ) : null}
        </div>
      </PageHeader>
      <AnnouncementBanner items={notices} />

      {allTeams.length > 1 ? (
        <nav aria-label="Team" className="flex flex-wrap gap-2">
          {[{ id: "", name: "Everyone" }, ...allTeams].map((t) => (
            <Link
              key={t.id || "all"}
              href={`/team-today?${new URLSearchParams({ ...(isToday ? {} : { day: istDate(day) }), ...(t.id ? { team: t.id } : {}) })}`}
              className={cn("rounded-full border px-3 py-1 text-sm", teamId === t.id ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent")}
            >
              {t.name}
            </Link>
          ))}
        </nav>
      ) : null}

      {teamRows.length ? (
        <section className="overflow-x-auto rounded-2xl border bg-card shadow-card" aria-label="Teams">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Team</th>
                <th className="px-2 py-2 text-right font-medium">People</th>
                <th className="px-2 py-2 text-right font-medium">Working</th>
                <th className="px-2 py-2 text-right font-medium">Idle or not started</th>
                <th className="px-2 py-2 text-right font-medium">Help requests</th>
                <th className="px-2 py-2 text-right font-medium">New, not called</th>
                <th className="px-2 py-2 text-right font-medium">Overdue follow-ups</th>
                <th className="px-4 py-2 text-right font-medium">Calls</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {teamRows.map((x) => (
                <tr key={x.t.id}>
                  <td className="px-4 py-2">
                    <Link href={`/team-today?team=${x.t.id}`} className="font-medium hover:underline">
                      {x.t.name}
                    </Link>
                    {x.leader ? <span className="block text-xs text-muted-foreground">Leader: {x.leader}</span> : null}
                  </td>
                  <td className="px-2 py-2 text-right tabular">{x.people}</td>
                  <td className="px-2 py-2 text-right tabular">{x.working}</td>
                  <td className={cn("px-2 py-2 text-right tabular", x.idle && "text-warning")}>{x.idle}</td>
                  <td className={cn("px-2 py-2 text-right tabular", x.help && "text-destructive")}>{x.help}</td>
                  <td className="px-2 py-2 text-right tabular">{x.uncalled}</td>
                  <td className={cn("px-2 py-2 text-right tabular", x.overdue && "text-destructive")}>{x.overdue}</td>
                  <td className="px-4 py-2 text-right tabular">{x.calls}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      <nav aria-label="Quick actions" className="flex flex-wrap gap-2">
        {[
          ["/leads?view=unassigned", "Assign leads"],
          ["/leads?view=overdue", "Overdue follow-ups"],
          ["/help", `Help requests${helpTotal ? ` (${helpTotal})` : ""}`],
          ["/tasks?who=team", "Team tasks"],
          ["/calendar", "Calendar"],
          ["/pipeline", "Pipeline board"],
          ["/reports", "Team performance"],
          ["/leads", "Team leads"],
        ].map(([href, label]) => (
          <Link key={href} href={href} className="rounded-full border bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent">
            {label}
          </Link>
        ))}
      </nav>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-6">
        {isToday ? <Kpi label="Working now" value={`${working} of ${rows.length}`} icon={UserCheck} hue={150} /> : null}
        {isToday ? <Kpi label="Idle or not started" value={notWorking} icon={UserX} tone={notWorking ? "alert" : undefined} hue={30} /> : null}
        <Kpi label="Calls logged" value={sum("calls")} icon={PhoneCall} hue={235} hint={<span>{sum("spoke")} answered</span>} />
        <Kpi label="Admissions" value={sum("admissions")} icon={GraduationCap} hue={145} />
        <Kpi label="People to check" value={flagged} icon={TriangleAlert} tone={flagged ? "alert" : undefined} hint={isToday ? <span>{sum("overdueNow")} overdue follow-ups, {sum("uncalledNew")} new not called, {tasksOverdue} tasks late</span> : undefined} href="/leads?view=overdue" />
        <Kpi label="Help requests" value={helpTotal} icon={LifeBuoy} tone={helpRows.some((h) => h.urgent) ? "alert" : undefined} href="/help" />
      </div>

      {rows.length ? (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rows.map(({ p, s, pr, flags }) => (
            <li key={p.id}>
              <Link
                href={`/employees/${p.id}${isToday ? "" : `?day=${istDate(day)}`}`}
                className={cn(
                  "flex h-full flex-col gap-3 rounded-2xl border bg-card p-4 shadow-card transition-shadow hover:shadow-pop focus-visible:outline-2",
                  flags.some((f) => f.level === "red") && "border-destructive/40",
                )}
              >
                <div className="flex items-start gap-3">
                  <PersonAvatar name={p.name} size={38} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="truncate font-semibold">{p.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {ROLE_LABEL[p.role]}, {p.workStart} to {p.workEnd}
                    </p>
                    {isToday ? <PresencePill state={pr.state} mins={pr.mins} className="self-start" /> : null}
                  </div>
                </div>

                <dl className="grid grid-cols-4 gap-2 text-center">
                  {[
                    ["Calls", goals.get(p.id) ? `${s.calls}/${goals.get(p.id)}` : s.calls],
                    ["Answered", s.spoke],
                    ["Students", s.leadsTouched],
                    ["Talk", s.talkSec ? talk(s.talkSec) : "–"],
                  ].map(([k, v]) => (
                    <div key={k as string} className="rounded-lg bg-muted/60 px-1 py-1.5">
                      <dt className="text-[11px] text-muted-foreground">{k}</dt>
                      <dd className="font-semibold tabular">{v}</dd>
                    </div>
                  ))}
                </dl>

                <HourBars s={s} startHour={startHour} endHour={endHour} />

                <p className="text-xs text-muted-foreground">
                  {s.firstAt ? (
                    <>
                      First {timeFmt.format(s.firstAt)}, last {timeFmt.format(s.lastAt!)}
                    </>
                  ) : (
                    "Nothing logged"
                  )}
                  {isToday ? (
                    <>
                      . <b className={cn("tabular", s.overdueNow ? "text-destructive" : "text-foreground")}>{s.overdueNow}</b> overdue,{" "}
                      <b className={cn("tabular", s.uncalledNew ? "text-warning" : "text-foreground")}>{s.uncalledNew}</b> new not called
                    </>
                  ) : null}
                  {s.tasksDone || s.tasksOverdue ? `. Tasks: ${s.tasksDone} done${s.tasksOverdue ? `, ${s.tasksOverdue} overdue` : ""}` : ""}
                  {s.breakMin || s.meetingMin ? `. Away: ${[s.breakMin ? `${s.breakMin} min break` : "", s.meetingMin ? `${s.meetingMin} min meetings` : ""].filter(Boolean).join(", ")}` : ""}
                </p>
                {help.get(p.id) ? (
                  <p className={cn("text-xs font-medium", help.get(p.id)!.urgent ? "text-destructive" : "text-info")}>
                    {help.get(p.id)!.n} open help request{help.get(p.id)!.n === 1 ? "" : "s"}
                    {help.get(p.id)!.urgent ? `, ${help.get(p.id)!.urgent} urgent` : ""}
                  </p>
                ) : null}
                <FlagList flags={flags} />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          <PhoneIncoming className="mx-auto mb-2 size-6" aria-hidden />
          No one who takes leads in this view.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Based on calls and messages logged in the CRM; it can&apos;t confirm a phone call really happened. Idle means no activity for {cfg.monitoring.idleMinutes} minutes during the shift
        while students are waiting. These limits are in Settings, General.
      </p>
    </>
  );
}
