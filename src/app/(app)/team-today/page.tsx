import { AnnouncementBanner } from "@/components/team/AnnouncementBanner";
import { activeFor } from "@/lib/announcements";
import Link from "next/link";
import { and, asc, inArray, isNull, ne, sql } from "drizzle-orm";
import { ChevronLeft, ChevronRight, PhoneIncoming, TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { PersonAvatar } from "@/components/common/visual";
import { PresencePill } from "@/components/team/bits";
import { helpRequests, teamMembers, teams } from "@/db/schema";
import { monthKey, monthProgress } from "@/lib/targets";
import { visibleOwners } from "@/lib/leadActions";
import { dayStats, flagsFor, presenceOf, type Presence } from "@/lib/monitor";
import { isSignedIn } from "@/lib/presence";
import { can } from "@/lib/permissions";
import { AnnounceDialog } from "@/components/team/AnnounceDialog";
import { requirePerm } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";
import { istDate } from "@/lib/time";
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

type Group = "online" | "idle" | "signed_out" | "away" | "off";

export default async function TeamToday({ searchParams }: { searchParams: Promise<{ day?: string; team?: string; status?: string }> }) {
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
  // The owner and admins watch the team; they are not part of it here.
  people = people.filter((p) => p.active && p.role !== "super_admin" && p.role !== "admin" && (!teamId || p.teamId === teamId));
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

  // Plain status groups for the filter chips, and the list filtered by the chip picked.
  const groupOf = (st: Presence): Group =>
    st === "active" ? "online" : st === "idle" || st === "not_started" ? "idle" : st === "signed_out" ? "signed_out" : st === "break" || st === "meeting" ? "away" : "off";
  const groupCount: Record<Group, number> = { online: 0, idle: 0, signed_out: 0, away: 0, off: 0 };
  for (const r of rows) groupCount[groupOf(r.pr.state)]++;
  const status = isToday && sp.status && sp.status in groupCount ? (sp.status as Group) : "";
  const shown = status ? rows.filter((r) => groupOf(r.pr.state) === status) : rows;
  const statusHref = (k: string) => `/team-today?${new URLSearchParams({ ...(teamId ? { team: teamId } : {}), ...(k ? { status: k } : {}) })}`;
  // Every warning across the team, worst first, for "Needs you now".
  const alerts = rows.flatMap((r) => r.flags.map((f) => ({ p: r.p, ...f }))).sort((a, b) => (a.level === b.level ? 0 : a.level === "red" ? -1 : 1));
  const [{ waiting: waitingLeads }] = can(me, "leads.assign")
    ? await db.execute(sql`select count(*)::int as waiting from leads l join statuses s on s.key = l.status_key where l.owner_id is null and not s.is_closed`).then((r) => (r as unknown as { rows: { waiting: number }[] }).rows)
    : [{ waiting: 0 }];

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

      <section aria-label="Who is working now" className="flex flex-col gap-3 rounded-2xl border bg-card p-4 shadow-card">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base">{isToday ? "Right now" : dayFmt.format(day)}</h2>
          <p className="text-sm text-muted-foreground tabular">
            {sum("calls")} calls, {sum("spoke")} answered, {sum("admissions")} admission{sum("admissions") === 1 ? "" : "s"} {isToday ? "today" : "that day"}
          </p>
        </div>
        {isToday ? (
          <nav aria-label="Filter by status" className="flex flex-wrap gap-2">
            {(
              [
                ["", "Everyone", rows.length, "bg-foreground/60"],
                ["online", "Working", groupCount.online, "bg-success"],
                ["idle", "Idle or not started", groupCount.idle, "bg-warning"],
                ["signed_out", "Not signed in", groupCount.signed_out, "bg-destructive"],
                ["away", "Break or meeting", groupCount.away, "bg-info"],
                ["off", "Off shift or leave", groupCount.off, "bg-muted-foreground/50"],
              ] as const
            )
              .filter(([k, , n]) => !k || n > 0)
              .map(([k, label, n, dot]) => (
                <Link
                  key={k || "all"}
                  href={statusHref(k)}
                  aria-current={status === k ? "page" : undefined}
                  className={cn(
                    "inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    status === k && "border-primary bg-accent font-medium",
                  )}
                >
                  <span className={cn("size-2 rounded-full", dot)} aria-hidden />
                  {label}
                  <span className="tabular text-muted-foreground">{n}</span>
                </Link>
              ))}
          </nav>
        ) : null}
      </section>

      {isToday && (alerts.length || helpTotal || waitingLeads) ? (
        <section aria-labelledby="needs-h" className="flex flex-col gap-2 rounded-2xl border border-destructive/30 bg-card p-4 shadow-card">
          <h2 id="needs-h" className="flex items-center gap-2 text-base">
            <TriangleAlert className="size-4 text-destructive" aria-hidden /> Needs you now
          </h2>
          <ul className="flex flex-col divide-y">
            {waitingLeads ? (
              <li>
                <Link href="/leads?view=unassigned" className="flex items-center justify-between gap-3 py-2 text-sm hover:underline">
                  <span>
                    <b>{waitingLeads}</b> new student{waitingLeads === 1 ? " is" : "s are"} waiting for a counsellor{groupCount.online ? "" : ": nobody is signed in to take them"}
                  </span>
                  <span className="shrink-0 text-xs font-medium text-primary">Assign</span>
                </Link>
              </li>
            ) : null}
            {helpTotal ? (
              <li>
                <Link href="/help" className="flex items-center justify-between gap-3 py-2 text-sm hover:underline">
                  <span>
                    <b>{helpTotal}</b> help request{helpTotal === 1 ? "" : "s"} from counsellors{helpRows.some((h) => h.urgent) ? ", some urgent" : ""}
                  </span>
                  <span className="shrink-0 text-xs font-medium text-primary">Reply</span>
                </Link>
              </li>
            ) : null}
            {alerts.slice(0, 8).map((a) => (
              <li key={a.p.id + a.text}>
                <Link href={`/employees/${a.p.id}`} className="flex items-center justify-between gap-3 py-2 text-sm hover:underline">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className={cn("size-2 shrink-0 rounded-full", a.level === "red" ? "bg-destructive" : "bg-warning")} aria-hidden />
                    <span className="truncate">
                      <b>{a.p.name}</b>: {a.text}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-medium text-primary">Open</span>
                </Link>
              </li>
            ))}
          </ul>
          {alerts.length > 8 ? <p className="text-xs text-muted-foreground">And {alerts.length - 8} more below.</p> : null}
        </section>
      ) : null}

      {shown.length ? (
        <section aria-labelledby="team-h" className="overflow-hidden rounded-2xl border bg-card shadow-card">
          <h2 id="team-h" className="sr-only">
            Your team
          </h2>
          <div className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1.6fr)_repeat(4,minmax(0,0.8fr))_minmax(0,1fr)] gap-3 border-b px-4 py-2 text-xs text-muted-foreground md:grid">
            <span>Counsellor</span>
            <span>Status</span>
            <span className="text-right">Calls</span>
            <span className="text-right">Answered</span>
            <span className="text-right">New not called</span>
            <span className="text-right">Overdue</span>
            <span className="text-right">Last activity</span>
          </div>
          <ul className="divide-y">
            {shown.map(({ p, s, pr, flags }) => {
              const goal = goals.get(p.id);
              const signedAt = p.signedInAt && isSignedIn(p, now) ? timeFmt.format(p.signedInAt) : null;
              return (
                <li key={p.id}>
                  <Link
                    href={`/employees/${p.id}${isToday ? "" : `?day=${istDate(day)}`}`}
                    className={cn(
                      "grid grid-cols-2 items-center gap-x-3 gap-y-2 px-4 py-3 text-sm transition-colors hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.6fr)_repeat(4,minmax(0,0.8fr))_minmax(0,1fr)]",
                      flags.some((f) => f.level === "red") && "bg-danger-soft/40",
                    )}
                  >
                    <span className="col-span-2 flex min-w-0 items-center gap-3 md:col-span-1">
                      <PersonAvatar name={p.name} size={34} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{p.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {p.workStart} to {p.workEnd}
                          {signedAt ? `, signed in ${signedAt}` : ""}
                        </span>
                      </span>
                    </span>
                    <span className="col-span-2 flex min-w-0 flex-col items-start gap-1 md:col-span-1">
                      {isToday ? <PresencePill state={pr.state} mins={pr.mins} /> : <span className="text-xs text-muted-foreground">{s.firstAt ? `${timeFmt.format(s.firstAt)} to ${timeFmt.format(s.lastAt!)}` : "Nothing logged"}</span>}
                      {help.get(p.id) ? (
                        <span className={cn("text-xs font-medium", help.get(p.id)!.urgent ? "text-destructive" : "text-info")}>
                          Asked for help{help.get(p.id)!.n > 1 ? ` (${help.get(p.id)!.n})` : ""}
                        </span>
                      ) : null}
                    </span>
                    <Stat label="Calls" value={goal ? `${s.calls}/${goal}` : s.calls} />
                    <Stat label="Answered" value={s.spoke} />
                    <Stat label="New not called" value={s.uncalledNew} tone={s.uncalledNew ? "warn" : undefined} />
                    <Stat label="Overdue" value={s.overdueNow} tone={s.overdueNow ? "bad" : undefined} />
                    <span className="col-span-2 text-xs text-muted-foreground md:col-span-1 md:text-right">{s.lastAt ? timeFmt.format(s.lastAt) : "–"}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          <PhoneIncoming className="mx-auto mb-2 size-6" aria-hidden />
          {status ? "No one with this status right now." : "No one who takes leads in this view."}
        </p>
      )}

      <nav aria-label="More for the team" className="flex flex-wrap gap-2">
        {[
          ["/leads?view=unassigned", "Assign leads"],
          ["/help", `Help requests${helpTotal ? ` (${helpTotal})` : ""}`],
          ["/tasks?who=team", "Team tasks"],
          ["/calendar", "Calendar"],
          ["/pipeline", "Pipeline board"],
          ["/reports", "Team performance"],
        ].map(([href, label]) => (
          <Link key={href} href={href} className="rounded-full border bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent">
            {label}
          </Link>
        ))}
      </nav>

      <p className="text-xs text-muted-foreground">
        Based on calls and messages logged in the CRM; it can&apos;t confirm a phone call really happened. Idle means no activity for {cfg.monitoring.idleMinutes} minutes during the shift
        while students are waiting. These limits are in Settings, General.
      </p>
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "warn" | "bad" }) {
  return (
    <span className="flex items-baseline justify-between gap-2 md:block md:text-right">
      <span className="text-xs text-muted-foreground md:sr-only">{label}</span>
      <span className={cn("font-semibold tabular", tone === "bad" && "text-destructive", tone === "warn" && "text-warning")}>{value}</span>
    </span>
  );
}
