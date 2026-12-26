import { AnnouncementBanner } from "@/components/team/AnnouncementBanner";
import { activeFor } from "@/lib/announcements";
import Link from "next/link";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNotNull,
  lte,
  sql,
  inArray,
} from "drizzle-orm";
import {
  CalendarCheck2,
  CalendarClock,
  GraduationCap,
  MessagesSquare,
  PhoneCall,
  Sparkles,
  Target,
  Timer,
  UserPlus,
} from "lucide-react";
import { EmptyState, PageHeader } from "@/components/common/bits";
import {
  Delta,
  Kpi,
  PersonAvatar,
  ProgressRing,
  SectionTitle,
} from "@/components/common/visual";
import { LeadCard, NextUpCard } from "@/components/leads/LeadCard";
import { Button } from "@/components/ui/button";
import {
  activities,
  appointments,
  leads,
  statuses,
  tasks,
  type Lead,
} from "@/db/schema";
import { taskRows } from "@/lib/tasks";
import { TaskList } from "@/components/tasks/TaskList";
import { fmtAgo, OUTCOME_LABEL } from "@/lib/format";
import { can } from "@/lib/permissions";
import { maskLead, redactLead, seesPhone, seesSource } from "@/lib/sourceAccess";
import { requireMember } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";
import { istAt, startOfIstDay } from "@/lib/time";
import { stageColor } from "@/lib/ui";
import { monthKey, monthLabel, monthProgress } from "@/lib/targets";
import { currentBatch } from "@/lib/callClock";
import { cn } from "@/lib/utils";

export const metadata = { title: "My Dashboard" };

const hello = (now: Date) => {
  const h = new Date(now.getTime() + 330 * 60_000).getUTCHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};
const timeFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
const dayFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "long",
  day: "numeric",
  month: "long",
});

export default async function Today({ searchParams }: { searchParams: Promise<{ skip?: string | string[] }> }) {
  const { me, db } = await requireMember();
  const skipRaw = (await searchParams).skip;
  // Students skipped this visit (only from the URL; nothing is saved).
  const skipped = new Set((Array.isArray(skipRaw) ? skipRaw : skipRaw ? skipRaw.split(",") : []).filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 30));
  const now = new Date();
  const d0 = startOfIstDay(now);
  const d1 = istAt(now, 24 * 60);
  const dPrev = new Date(d0.getTime() - 86_400_000);
  const d7 = new Date(d0.getTime() - 6 * 86_400_000);
  const ist = new Date(now.getTime() + 330 * 60_000);
  const monthStart = new Date(
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60_000,
  );
  const lastMonthStart = new Date(
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - 1, 1) - 330 * 60_000,
  );
  const sameDayLastMonth = new Date(
    lastMonthStart.getTime() + (now.getTime() - monthStart.getTime()),
  );
  const [cfg, sts] = await Promise.all([
    getSettings(db),
    db.select().from(statuses).orderBy(asc(statuses.sort)),
  ]);
  const st = new Map(sts.map((s) => [s.key, s]));
  const mine = eq(leads.ownerId, me.id);
  const editable = can(me, "leads.edit");
  const src = seesSource(me);
  const phoneOk = seesPhone(me);

  const rows = await db
    .select({ lead: leads })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(
      and(
        mine,
        eq(statuses.isClosed, false),
        isNotNull(leads.nextFollowUpAt),
        lte(leads.nextFollowUpAt, new Date(now.getTime() + 7 * 86_400_000)),
      ),
    )
    .orderBy(asc(leads.nextFollowUpAt));
  const list = rows.map((r) => r.lead);

  const [callStats] = await db
    .select({
      today: sql<number>`count(*) filter (where ${activities.createdAt} >= ${d0})::int`,
      yesterday: sql<number>`count(*) filter (where ${activities.createdAt} >= ${dPrev} and ${activities.createdAt} < ${d0})::int`,
      spokeToday: sql<number>`count(*) filter (where ${activities.createdAt} >= ${d0} and ${activities.outcome} = 'spoke')::int`,
      spokeYesterday: sql<number>`count(*) filter (where ${activities.createdAt} >= ${dPrev} and ${activities.createdAt} < ${d0} and ${activities.outcome} = 'spoke')::int`,
      leadsDoneToday: sql<number>`count(distinct ${activities.leadId}) filter (where ${activities.createdAt} >= ${d0})::int`,
    })
    .from(activities)
    .where(
      and(
        eq(activities.actorId, me.id),
        eq(activities.type, "call"),
        gte(activities.createdAt, dPrev),
      ),
    );
  const spark = (
    (await db.execute(sql`
      select coalesce(c.n, 0)::int as n from generate_series(0, 6) g(i)
      left join (select (date_trunc('day', created_at at time zone 'Asia/Kolkata'))::date as d, count(*) as n from activities
                 where actor_id = ${me.id} and type = 'call' and created_at >= ${d7} group by 1) c
        on c.d = (date_trunc('day', ${d7}::timestamptz at time zone 'Asia/Kolkata'))::date + g.i
      order by g.i`)) as unknown as { rows: { n: number }[] }
  ).rows.map((r) => r.n);
  const [mine2] = await db
    .select({
      freshToday: sql<number>`count(*) filter (where ${leads.assignedAt} >= ${d0})::int`,
      freshYesterday: sql<number>`count(*) filter (where ${leads.assignedAt} >= ${dPrev} and ${leads.assignedAt} < ${d0})::int`,
      admitMonth: sql<number>`count(*) filter (where ${statuses.isAdmitted} and ${leads.stageChangedAt} >= ${monthStart})::int`,
      admitLast: sql<number>`count(*) filter (where ${statuses.isAdmitted} and ${leads.stageChangedAt} >= ${lastMonthStart} and ${leads.stageChangedAt} < ${sameDayLastMonth})::int`,
    })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(mine);
  const pipeline = await db
    .select({ key: leads.statusKey, n: sql<number>`count(*)::int` })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(
      and(mine, eq(statuses.kind, "pipeline"), eq(statuses.isEnrolled, false)),
    )
    .groupBy(leads.statusKey);
  const appts = await db
    .select({ a: appointments, name: leads.name })
    .from(appointments)
    .innerJoin(leads, eq(leads.id, appointments.leadId))
    .where(
      and(
        eq(appointments.ownerId, me.id),
        eq(appointments.status, "scheduled"),
        gte(appointments.startsAt, d0),
        lte(appointments.startsAt, d1),
      ),
    )
    .orderBy(asc(appointments.startsAt));
  const myTasks = await taskRows(
    db,
    me,
    and(
      eq(tasks.assigneeId, me.id),
      inArray(tasks.status, ["open", "in_progress", "waiting", "blocked"]),
      lte(tasks.dueAt, d1),
    ),
    8,
  );
  const month = monthKey(now);
  const [goal] = await monthProgress(db, month, [me.id]);
  const recent = await db
    .select({ a: activities, name: leads.name, leadId: leads.id })
    .from(activities)
    .innerJoin(leads, eq(leads.id, activities.leadId))
    .where(and(eq(activities.actorId, me.id)))
    .orderBy(desc(activities.createdAt))
    .limit(6);

  // Work queue in the order to do it; each student once, in the first group that fits.
  const due = list.filter((l) => l.nextFollowUpAt! <= now);
  const used = new Set<string>();
  const overdueCut = now.getTime() - 15 * 60_000;
  const take = (
    f: (l: Lead) => boolean,
    sort?: (a: Lead, b: Lead) => number,
  ) => {
    const out = due.filter((l) => !used.has(l.id) && f(l));
    out.forEach((l) => used.add(l.id));
    return sort ? out.sort(sort) : out;
  };
  const groups = [
    {
      key: "new",
      reason: "a new enquiry",
      title: "New enquiries",
      hint: "fastest call wins the student",
      items: take(
        (l) => l.attempts === 0 && !st.get(l.statusKey)?.isContacted,
        (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
      ),
    },
    {
      key: "close",
      reason: "close to admission",
      title: "Close to admission",
      hint: "applications, documents and fees",
      items: take((l) => !!st.get(l.statusKey)?.isApplied),
    },
    {
      key: "high",
      reason: "high priority",
      title: "High priority",
      hint: "",
      items: take((l) => l.priority === "high" || l.priority === "urgent"),
    },
    {
      key: "overdue",
      reason: "overdue follow-up",
      title: "Overdue follow-ups",
      hint: "these slipped",
      items: take((l) => l.nextFollowUpAt!.getTime() < overdueCut),
    },
    {
      key: "missed",
      reason: "missed the last call",
      title: "Missed previous calls",
      hint: "try again and send a WhatsApp",
      items: take((l) => l.statusKey === "contact_attempted"),
    },
    {
      key: "due",
      reason: "follow-up due now",
      title: "Follow up now",
      hint: "",
      items: take(() => true),
    },
  ].filter((g) => g.items.length);
  const nextGroup = groups.find((g) => g.items.some((l) => !skipped.has(l.id)));
  const next = nextGroup?.items.find((l) => !skipped.has(l.id));
  const nextReason = nextGroup?.reason ?? "";
  const [last] = next
    ? await db
        .select({ outcome: activities.outcome, body: activities.body, at: activities.createdAt, meta: activities.meta })
        .from(activities)
        .where(and(eq(activities.leadId, next.id), eq(activities.type, "call")))
        .orderBy(desc(activities.createdAt))
        .limit(1)
    : [];
  const lastCall = last
    ? [OUTCOME_LABEL[last.outcome ?? "spoke"], fmtAgo(last.at, now), typeof last.meta?.interest === "string" ? last.meta.interest : null, last.body ? `"${last.body.slice(0, 140)}"` : null].filter(Boolean).join(", ")
    : null;
  const skipHref = next ? `/today?skip=${[...skipped, next.id].join(",")}` : undefined;
  const [todayStats] = await db
    .select({
      spoke: sql<number>`count(*) filter (where ${activities.outcome} = 'spoke')::int`,
      noAnswer: sql<number>`count(*) filter (where ${activities.outcome} <> 'spoke')::int`,
    })
    .from(activities)
    .where(and(eq(activities.actorId, me.id), eq(activities.type, "call"), gte(activities.createdAt, d0)));
  const later = list.filter(
    (l) => l.nextFollowUpAt! > now && l.nextFollowUpAt! < d1,
  );
  // Booked sessions and follow-ups for the rest of today, in time order.
  const agenda = [
    ...appts
      .filter(
        ({ a }) =>
          a.startsAt.getTime() + a.durationMin * 60_000 > now.getTime(),
      )
      .map(({ a, name }) => ({
        id: `a-${a.id}`,
        at: a.startsAt,
        name,
        leadId: a.leadId,
        kind: a.kind,
        color: "var(--brand)",
      })),
    ...later.map((l) => ({
      id: l.id,
      at: l.nextFollowUpAt!,
      name: l.name,
      leadId: l.id,
      kind: null as string | null,
      color: stageColor(l.statusKey, st.get(l.statusKey)?.tone),
    })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const upcoming = list.filter((l) => l.nextFollowUpAt! >= d1);
  const doneToday = callStats.leadsDoneToday;
  const dayTotal = doneToday + due.length + later.length;
  const card = (l: Lead) => (
    <LeadCard
      key={l.id}
      lead={maskLead(redactLead(l, src), phoneOk)}
      stage={st.get(l.statusKey)}
      now={now}
      messages={cfg.messageTemplates}
      counsellor={me.name}
      canEdit={editable}
      showSource={src}
    />
  );
  const pipeMax = Math.max(1, ...pipeline.map((p) => p.n));
  const pipeRows = sts
    .filter((s) => s.kind === "pipeline" && !s.isEnrolled)
    .map((s) => ({ s, n: pipeline.find((p) => p.key === s.key)?.n ?? 0 }))
    .filter((x) => x.n > 0);

  const notices = await activeFor(db, { id: me.id, teamId: me.teamId ?? null });
  const batch = await currentBatch(db, me.id, now);
  const timeOnly = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
  return (
    <>
      <PageHeader
        eyebrow={dayFmt.format(now)}
        title={`${hello(now)}, ${me.name.split(" ")[0]}`}
        description={
          due.length
            ? `${due.length} student${due.length === 1 ? "" : "s"} to call now. Start with the card below.`
            : "Nothing waiting right now. New enquiries land here the moment they arrive."
        }
      >
        <Button asChild variant="outline" size="sm">
          <Link href="/pipeline">My pipeline</Link>
        </Button>
        <Button
          asChild
          size="sm"
          className="bg-brand text-brand-foreground hover:bg-brand/90"
        >
          <Link href="/follow-ups">All follow-ups</Link>
        </Button>
      </PageHeader>
      <AnnouncementBanner items={notices} />
      {batch ? (
        <section aria-label="New leads to call" className={cn("flex flex-wrap items-center gap-3 rounded-xl border p-3 text-sm", batch.deadline.getTime() - now.getTime() < 5 * 60_000 ? "border-destructive/40 bg-danger-soft" : "border-warning/40 bg-warning-soft")}>
          <Timer className="size-5 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">
            <b>
              Call {batch.left} new lead{batch.left === 1 ? "" : "s"} by {timeOnly.format(batch.deadline)}
            </b>
            . Save each call with its result. Leads not called by then move to another counsellor.
          </p>
          <Link href="/my-leads?view=new" className="font-medium underline">
            Show them
          </Link>
        </section>
      ) : null}

      <section
        aria-label="Your numbers"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <Kpi
          label="To call now"
          value={due.length}
          icon={CalendarClock}
          tone={
            due.some((l) => l.nextFollowUpAt!.getTime() < overdueCut)
              ? "alert"
              : undefined
          }
          hint={
            <span>
              {
                due.filter((l) => l.nextFollowUpAt!.getTime() < overdueCut)
                  .length
              }{" "}
              overdue, {later.length} later today
            </span>
          }
          href="/follow-ups?view=today"
        />
        <Kpi
          label="New leads today"
          value={mine2.freshToday}
          icon={UserPlus}
          href="/my-leads?view=new"
          delta={
            <Delta
              now={mine2.freshToday}
              before={mine2.freshYesterday}
              suffix="vs yesterday"
            />
          }
        />
        <Kpi
          label="Calls today"
          value={callStats.today}
          icon={PhoneCall}
          spark={spark}
          hint={<span>{todayStats.spoke} spoke, {todayStats.noAnswer} not reached{goal?.dailyCallsTarget ? `, target ${goal.dailyCallsTarget}` : ""}</span>}
          delta={
            <Delta
              now={callStats.today}
              before={callStats.yesterday}
              suffix="vs yesterday"
            />
          }
        />
        <Kpi
          label="Admissions this month"
          value={mine2.admitMonth}
          icon={GraduationCap}
          href="#my-progress"
          delta={
            <Delta
              now={mine2.admitMonth}
              before={mine2.admitLast}
              suffix="vs same point last month"
            />
          }
        />
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          {next ? (
            <NextUpCard
              lead={maskLead(redactLead(next, src), phoneOk)}
              stage={st.get(next.statusKey)}
              now={now}
              messages={cfg.messageTemplates}
              counsellor={me.name}
              reason={nextReason}
              canEdit={editable}
              showSource={src}
              lastCall={lastCall}
              skipHref={skipHref}
            />
          ) : (
            <EmptyState title="You're all caught up" icon={Sparkles}>
              {skipped.size ? (
                <>
                  You skipped {skipped.size}. <Link href="/today" className="underline">Show them again</Link>.{" "}
                </>
              ) : null}
              There are no more calls scheduled for now.
              {later.length ? ` ${later.length} follow-ups later today.` : ""}
            </EmptyState>
          )}

          {groups.map((g) => (
            <section
              key={g.key}
              className="flex flex-col gap-2"
              aria-label={g.title}
            >
              <SectionTitle title={g.title} count={g.items.length}>
                {g.hint ? (
                  <span className="text-xs text-muted-foreground">
                    {g.hint}
                  </span>
                ) : null}
              </SectionTitle>
              <div className="divide-y overflow-hidden rounded-xl border bg-card shadow-card">
                {g.items.map(card)}
              </div>
            </section>
          ))}

          {later.length ? (
            <section className="flex flex-col gap-2" aria-label="Later today">
              <SectionTitle title="Later today" count={later.length} />
              <div className="divide-y overflow-hidden rounded-xl border bg-card shadow-card">
                {later.map(card)}
              </div>
            </section>
          ) : null}
          {upcoming.length ? (
            <details className="overflow-hidden rounded-xl border bg-card shadow-card">
              <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-sm font-medium">
                Next 7 days{" "}
                <span className="rounded-full bg-muted px-2 text-xs tabular">
                  {upcoming.length}
                </span>
              </summary>
              <div className="divide-y border-t">{upcoming.map(card)}</div>
            </details>
          ) : null}
        </div>

        <aside className="flex min-w-0 flex-col gap-4">
          <div className="rounded-xl border bg-card p-4 shadow-card">
            <p className="text-sm font-medium">Today&apos;s progress</p>
            <div className="mt-3 flex items-center gap-4">
              <ProgressRing
                value={doneToday}
                max={dayTotal}
                label={`${doneToday} of ${dayTotal} students called today`}
              />
              <div className="text-sm">
                <p>
                  <b className="tabular">{doneToday}</b> of{" "}
                  <b className="tabular">{dayTotal}</b> students called
                </p>
                <p className="mt-1 inline-flex items-center gap-1.5 text-muted-foreground">
                  <MessagesSquare className="size-3.5" aria-hidden />{" "}
                  {callStats.spokeToday} conversations
                </p>
              </div>
            </div>
          </div>

          {myTasks.length ? (
            <div className="rounded-xl border bg-card p-4 shadow-card">
              <SectionTitle title="My tasks" count={myTasks.length}>
                <Link
                  href="/tasks"
                  className="text-xs text-muted-foreground hover:text-foreground hover:underline"
                >
                  all tasks
                </Link>
              </SectionTitle>
              <TaskList rows={myTasks} empty="" />
            </div>
          ) : null}

          <div className="rounded-xl border bg-card p-4 shadow-card">
            <SectionTitle title="Agenda" count={agenda.length}>
              <Link
                href="/calendar"
                className="text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                rest of today
              </Link>
            </SectionTitle>
            {agenda.length ? (
              <ol className="mt-3 flex flex-col gap-2.5">
                {agenda.slice(0, 10).map((x) => (
                  <li key={x.id} className="flex items-center gap-3 text-sm">
                    <span className="w-16 shrink-0 text-xs font-medium text-muted-foreground tabular">
                      {timeFmt.format(x.at)}
                    </span>
                    <span
                      className="h-6 w-0.5 rounded-full"
                      style={{ background: x.color }}
                      aria-hidden
                    />
                    <Link
                      href={`/leads/${x.leadId}`}
                      className="min-w-0 flex-1 truncate hover:underline"
                    >
                      {x.name}
                    </Link>
                    {x.kind ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium capitalize">
                        <CalendarCheck2 className="size-3" aria-hidden />{" "}
                        {x.kind}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">
                Nothing else scheduled today.
              </p>
            )}
          </div>

          {goal && (goal.dailyCallsTarget || goal.dailyFollowUpsTarget || goal.applicationsTarget) ? (
            <div className="rounded-xl border bg-card p-4 shadow-card" aria-label="Today's targets">
              <SectionTitle title="Today's targets" />
              <ul className="mt-3 flex flex-col gap-3">
                {(
                  [
                    ["Calls today", callStats.today, goal.dailyCallsTarget],
                    ["Follow-ups done today", doneToday, goal.dailyFollowUpsTarget],
                    ["Applications this month", goal.applications, goal.applicationsTarget],
                  ] as const
                )
                  .filter(([, , t]) => t > 0)
                  .map(([k, done, t]) => (
                    <li key={k} className="flex items-center gap-3">
                      <ProgressRing value={done} max={t} size={48} label={`${done} of ${t} ${k.toLowerCase()}`} />
                      <p className="text-sm text-muted-foreground">
                        <span className="block font-medium text-foreground">{k}</span>
                        <b className="text-foreground tabular">{done}</b> of {t}, {Math.max(0, t - done)} to go ({Math.min(100, Math.round((done / t) * 100))}%)
                      </p>
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}
          {goal && (goal.admissionsTarget || goal.callsTarget) ? (
            <div id="my-progress" className="scroll-mt-20 rounded-xl border bg-card p-4 shadow-card">
              <SectionTitle title={`${monthLabel(month)} target`}>
                <Target className="size-4 text-muted-foreground" aria-hidden />
              </SectionTitle>
              <div className="mt-3 grid grid-cols-2 gap-3">
                {goal.admissionsTarget ? (
                  <div className="flex flex-col items-center gap-1 text-center">
                    <ProgressRing
                      value={goal.admissions}
                      max={goal.admissionsTarget}
                      size={70}
                      label={`${goal.admissions} of ${goal.admissionsTarget} admissions`}
                    />
                    <p className="text-xs text-muted-foreground">
                      <b className="text-foreground tabular">
                        {goal.admissions}
                      </b>{" "}
                      of {goal.admissionsTarget} admissions
                    </p>
                  </div>
                ) : null}
                {goal.callsTarget ? (
                  <div className="flex flex-col items-center gap-1 text-center">
                    <ProgressRing
                      value={goal.calls}
                      max={goal.callsTarget}
                      size={70}
                      label={`${goal.calls} of ${goal.callsTarget} calls`}
                    />
                    <p className="text-xs text-muted-foreground">
                      <b className="text-foreground tabular">{goal.calls}</b> of{" "}
                      {goal.callsTarget} calls
                    </p>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="rounded-xl border bg-card p-4 shadow-card">
            <SectionTitle title="My pipeline" />
            {pipeRows.length ? (
              <ul className="mt-3 flex flex-col gap-2">
                {pipeRows.map(({ s, n }) => (
                  <li key={s.key}>
                    <Link
                      href={`/my-leads?stage=${s.key}`}
                      className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm"
                    >
                      <span className="truncate group-hover:underline">
                        {s.label}
                      </span>
                      <span className="text-xs font-semibold tabular">{n}</span>
                      <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted">
                        <span
                          className="block h-full rounded-full"
                          style={{
                            width: `${(n / pipeMax) * 100}%`,
                            background: stageColor(s.key, s.tone),
                          }}
                        />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">
                No open students yet.
              </p>
            )}
          </div>

          <div className="rounded-xl border bg-card p-4 shadow-card">
            <SectionTitle title="Your recent activity" />
            {recent.length ? (
              <ul className="mt-3 flex flex-col gap-3">
                {recent.map(({ a, name, leadId }) => (
                  <li key={a.id} className="flex items-start gap-2.5 text-sm">
                    <PersonAvatar name={name} size={24} />
                    <div className="min-w-0">
                      <p className="truncate">
                        <Link
                          href={`/leads/${leadId}`}
                          className="font-medium hover:underline"
                        >
                          {name}
                        </Link>
                        <span className="text-muted-foreground">
                          {" "}
                          {a.type === "call"
                            ? `call: ${a.outcome ? OUTCOME_LABEL[a.outcome].toLowerCase() : ""}`
                            : a.type === "whatsapp"
                              ? "WhatsApp sent"
                              : a.type === "note"
                                ? "note added"
                                : a.type.replace(/_/g, " ")}
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {fmtAgo(a.createdAt, now)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">
                Calls you log show up here.
              </p>
            )}
          </div>
        </aside>
      </div>
    </>
  );
}
