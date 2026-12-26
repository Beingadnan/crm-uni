import Link from "next/link";
import { WhatsAppIcon } from "@/components/common/WhatsAppIcon";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, gte, isNull, lt, sql, inArray } from "drizzle-orm";
import {
  ArrowLeft,
  ChevronLeft,
  Users,
  ChevronRight,
  FileText,
  NotebookPen,
  Phone,
  Shuffle,
  StepForward,
} from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { isSignedIn } from "@/lib/presence";
import { monthKey, monthProgress } from "@/lib/targets";
import { PersonAvatar, SectionTitle } from "@/components/common/visual";
import { FlagList, HourBars, PresencePill, talk } from "@/components/team/bits";
import { activities, leads, statuses, tasks, teamMembers } from "@/db/schema";
import { taskPeopleFor, taskRows } from "@/lib/tasks";
import { TaskDialog } from "@/components/tasks/TaskDialog";
import { TaskList } from "@/components/tasks/TaskList";
import { OUTCOME_LABEL, fmtAgo } from "@/lib/format";
import { visibleOwners } from "@/lib/leadActions";
import { dayStats, flagsFor, presenceOf } from "@/lib/monitor";
import { ROLE_LABEL } from "@/lib/permissions";
import { requirePerm } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";
import { hhmm, istDate, startOfIstDay } from "@/lib/time";
import { cn } from "@/lib/utils";

export const metadata = { title: "Employee" };
export const dynamic = "force-dynamic";

const timeFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
});
const dayFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "long",
  day: "numeric",
  month: "long",
});

const KIND: Record<string, { icon: typeof Phone; label: string }> = {
  call: { icon: Phone, label: "Call" },
  whatsapp: { icon: WhatsAppIcon, label: "WhatsApp" },
  note: { icon: NotebookPen, label: "Note" },
  status_change: { icon: StepForward, label: "Stage" },
  follow_up_set: { icon: StepForward, label: "Follow-up" },
  reassigned: { icon: Shuffle, label: "Moved" },
  edited: { icon: FileText, label: "Edited" },
};

export default async function EmployeeDay({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ day?: string }>;
}) {
  const { me, db } = await requirePerm("reports.view");
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const owners = await visibleOwners(db, me);
  if (owners !== "all" && !owners.includes(id)) notFound();
  const [p] = await db
    .select()
    .from(teamMembers)
    .where(and(eq(teamMembers.id, id), isNull(teamMembers.deletedAt)));
  if (!p || p.role === "partner") notFound();

  const now = new Date();
  const asked =
    sp.day && /^\d{4}-\d{2}-\d{2}$/.test(sp.day)
      ? new Date(`${sp.day}T12:00:00+05:30`)
      : now;
  const day = Number.isNaN(asked.getTime()) || asked > now ? now : asked;
  const isToday = istDate(day) === istDate(now);
  const from = startOfIstDay(day);
  const to = new Date(from.getTime() + 86_400_000);
  const cfg = await getSettings(db);
  const s = (await dayStats(db, [p], day, now)).get(p.id)!;
  const pr = isToday ? presenceOf(p, s, cfg.monitoring, now, cfg.distribution.onlySignedIn ?? true) : null;
  const flags = flagsFor(
    s,
    pr ?? { state: "off_shift", mins: 0 },
    cfg.monitoring,
  ).filter(
    (f) =>
      isToday ||
      !/^(Not started|No activity|\d+ (follow-ups|new students))/.test(f.text),
  );

  const [log, overdue, fresh] = await Promise.all([
    db
      .select({ a: activities, name: leads.name })
      .from(activities)
      .innerJoin(leads, eq(leads.id, activities.leadId))
      .where(
        and(
          eq(activities.actorId, p.id),
          gte(activities.createdAt, from),
          lt(activities.createdAt, to),
        ),
      )
      .orderBy(desc(activities.createdAt))
      .limit(400),
    db
      .select({
        id: leads.id,
        name: leads.name,
        at: leads.nextFollowUpAt,
        course: leads.course,
      })
      .from(leads)
      .innerJoin(statuses, eq(statuses.key, leads.statusKey))
      .where(
        and(
          eq(leads.ownerId, p.id),
          eq(statuses.isClosed, false),
          sql`${leads.nextFollowUpAt} < ${new Date(now.getTime() - 15 * 60_000)}`,
        ),
      )
      .orderBy(asc(leads.nextFollowUpAt))
      .limit(12),
    db
      .select({
        id: leads.id,
        name: leads.name,
        at: leads.assignedAt,
        course: leads.course,
      })
      .from(leads)
      .innerJoin(statuses, eq(statuses.key, leads.statusKey))
      .where(
        and(
          eq(leads.ownerId, p.id),
          eq(statuses.isClosed, false),
          eq(leads.attempts, 0),
          isNull(leads.firstContactedAt),
        ),
      )
      .orderBy(asc(leads.assignedAt))
      .limit(12),
  ]);

  const openTasks = await taskRows(
    db,
    me,
    and(
      eq(tasks.assigneeId, p.id),
      inArray(tasks.status, ["open", "in_progress", "waiting", "blocked"]),
    ),
    20,
  );
  const taskPeople = await taskPeopleFor(db, me);
  const canGive = taskPeople.some((x) => x.id === p.id);
  const nav = (d: Date) => `/employees/${p.id}?day=${istDate(d)}`;
  const [month] = await monthProgress(db, monthKey(now), [p.id]);
  const [{ open: openLeads }] = (
    (await db.execute(sql`select count(*)::int as open from leads l join statuses s on s.key = l.status_key where l.owner_id = ${p.id}::uuid and not s.is_closed`)) as unknown as {
      rows: { open: number }[];
    }
  ).rows;
  const signedAt = p.signedInAt && isSignedIn(p, now) ? timeFmt.format(p.signedInAt) : null;
  const takesLeads = p.receivesLeads && p.role !== "super_admin" && p.role !== "admin";
  const startHour = Math.floor(hhmm(p.workStart) / 60);
  const endHour = Math.max(startHour + 1, Math.ceil(hhmm(p.workEnd) / 60));

  return (
    <>
      <Link
        href="/team-today"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Team Today
      </Link>
      <PageHeader
        title={p.name}
        description={`${ROLE_LABEL[p.role]}, shift ${p.workStart} to ${p.workEnd}. ${dayFmt.format(day)}.`}
      >
        <div className="flex items-center gap-1">
          <Link
            href={nav(new Date(day.getTime() - 86_400_000))}
            className="grid size-8 place-items-center rounded-lg bg-white/15 text-white hover:bg-white/25"
            aria-label="Previous day"
          >
            <ChevronLeft className="size-4" />
          </Link>
          {!isToday ? (
            <>
              <Link
                href={`/employees/${p.id}`}
                className="rounded-lg bg-white/15 px-3 py-1.5 text-sm text-white hover:bg-white/25"
              >
                Today
              </Link>
              <Link
                href={nav(new Date(day.getTime() + 86_400_000))}
                className="grid size-8 place-items-center rounded-lg bg-white/15 text-white hover:bg-white/25"
                aria-label="Next day"
              >
                <ChevronRight className="size-4" />
              </Link>
            </>
          ) : null}
        </div>
      </PageHeader>

      <section aria-label="Status" className="flex flex-col gap-4 rounded-2xl border bg-card p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <PersonAvatar name={p.name} size={48} />
            <div className="flex flex-col gap-1">
              {pr ? <PresencePill state={pr.state} mins={pr.mins} className="self-start" /> : null}
              <p className="text-sm text-muted-foreground">
                {isToday && takesLeads ? (signedAt ? `Signed in at ${signedAt}. ` : "Not signed in today, so no new leads. ") : ""}
                {s.firstAt ? `First activity ${timeFmt.format(s.firstAt)}, last ${timeFmt.format(s.lastAt!)}.` : "Nothing logged this day."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href={`/leads?view=open&owner=${p.id}`}>
                <Users /> Their students ({openLeads})
              </Link>
            </Button>
            {canGive ? <TaskDialog people={taskPeople} meId={me.id} defaultAssignee={p.id} /> : null}
          </div>
        </div>
        <dl className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {(
            [
              ["Calls", month?.dailyCallsTarget ? `${s.calls}/${month.dailyCallsTarget}` : s.calls],
              ["Answered", s.spoke],
              ["Students worked", s.leadsTouched],
              ["WhatsApp", s.whatsapp],
              ["Talk time", s.talkSec ? talk(s.talkSec) : "–"],
              ["Admissions", s.admissions],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="rounded-xl bg-muted/60 px-2 py-2.5 text-center">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="text-lg font-semibold tabular">{v}</dd>
            </div>
          ))}
        </dl>
        {flags.length ? (
          <div className="rounded-xl border border-destructive/30 bg-danger-soft/40 p-3">
            <p className="mb-1.5 text-sm font-medium">Worth a look</p>
            <FlagList flags={flags} />
          </div>
        ) : null}
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="flex flex-col gap-6">
          {month && (month.admissionsTarget || month.callsTarget) ? (
            <section className="rounded-2xl border bg-card p-4 shadow-card" aria-label="This month">
              <SectionTitle title="This month's targets" />
              <ul className="mt-3 flex flex-col gap-3 text-sm">
                {(
                  [
                    ["Admissions", month.admissions, month.admissionsTarget],
                    ["Calls", month.calls, month.callsTarget],
                    ["Applications", month.applications, month.applicationsTarget],
                  ] as const
                )
                  .filter(([, , goal]) => goal > 0)
                  .map(([k, done, goal]) => (
                    <li key={k}>
                      <span className="flex justify-between">
                        <span>{k}</span>
                        <span className="tabular">
                          <b>{done}</b> of {goal}
                        </span>
                      </span>
                      <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted">
                        <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.min(100, Math.round((done / goal) * 100))}%` }} />
                      </span>
                    </li>
                  ))}
              </ul>
            </section>
          ) : null}
          <section className="rounded-2xl border bg-card p-4 shadow-card" aria-label="Overdue now">
            <SectionTitle title="Follow-ups overdue" count={s.overdueNow}>
              {s.overdueNow ? (
                <Link href={`/leads?view=overdue&owner=${p.id}`} className="text-xs font-medium text-primary hover:underline">
                  See all
                </Link>
              ) : null}
            </SectionTitle>
            <StudentList rows={overdue.map((r) => ({ ...r, hint: r.at ? `due ${fmtAgo(r.at)}` : "" }))} empty="No overdue follow-ups." />
          </section>
          <section className="rounded-2xl border bg-card p-4 shadow-card" aria-label="New, not called">
            <SectionTitle title="New students not called yet" count={s.uncalledNew}>
              {s.uncalledNew ? (
                <Link href={`/leads?view=new&owner=${p.id}`} className="text-xs font-medium text-primary hover:underline">
                  See all
                </Link>
              ) : null}
            </SectionTitle>
            <StudentList rows={fresh.map((r) => ({ ...r, hint: r.at ? `given ${fmtAgo(r.at)}` : "" }))} empty="Every new student has been called." />
          </section>
          <section className="rounded-2xl border bg-card p-4 shadow-card" aria-label="Open tasks">
            <SectionTitle title="Open tasks" count={openTasks.length} />
            <TaskList rows={openTasks} empty="No open tasks." />
          </section>
        </div>

        <div className="flex flex-col gap-6">
          <section className="rounded-2xl border bg-card p-4 shadow-card" aria-label="Calls by hour">
            <SectionTitle title="Calls through the day" />
            <div className="mt-3">
              <HourBars s={s} startHour={startHour} endHour={endHour} height={64} />
              <div className="mt-1 flex justify-between text-xs text-muted-foreground tabular">
                <span>{p.workStart}</span>
                <span>{p.workEnd}</span>
              </div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Longest gap with nothing logged: <b className="text-foreground">{s.longestGapMin} min</b>. Break {s.breakMin} min, meetings {s.meetingMin} min.
            </p>
          </section>
          <section className="rounded-2xl border bg-card p-4 shadow-card" aria-label="What they did">
            <SectionTitle title="What they did" count={log.length} />
            {log.length ? (
              <ol className="mt-3 flex max-h-[36rem] flex-col overflow-y-auto pr-1">
                {log.map(({ a, name }) => {
                  const k = KIND[a.type] ?? { icon: FileText, label: a.type.replace(/_/g, " ") };
                  const Icon = k.icon;
                  return (
                    <li key={a.id} className="grid grid-cols-[4.5rem_1.5rem_minmax(0,1fr)] items-start gap-2 border-b py-2 text-sm last:border-0">
                      <span className="text-xs text-muted-foreground tabular">{timeFmt.format(a.createdAt)}</span>
                      <Icon className="mt-0.5 size-4 text-muted-foreground" aria-label={k.label} />
                      <div className="min-w-0">
                        <p>
                          <Link href={`/leads/${a.leadId}`} className="font-medium hover:underline">
                            {name}
                          </Link>{" "}
                          <span className="text-muted-foreground">
                            {a.type === "call" && a.outcome ? `call, ${OUTCOME_LABEL[a.outcome].toLowerCase()}` : k.label.toLowerCase()}
                          </span>
                        </p>
                        {a.body ? <p className="line-clamp-2 text-xs text-muted-foreground">{a.body}</p> : null}
                        {a.type === "call" && a.outcome === "spoke" && !a.body?.trim() ? <p className="text-xs text-warning">No note saved</p> : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">Nothing logged on this day.</p>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

function StudentList({
  rows,
  empty,
}: {
  rows: { id: string; name: string; course: string | null; hint: string }[];
  empty: string;
}) {
  if (!rows.length)
    return <p className="mt-3 text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="mt-3 flex flex-col gap-2">
      {rows.map((r) => (
        <li
          key={r.id}
          className="flex items-center justify-between gap-2 text-sm"
        >
          <Link
            href={`/leads/${r.id}`}
            className="min-w-0 truncate hover:underline"
          >
            {r.name}
            {r.course ? (
              <span className="text-muted-foreground">, {r.course}</span>
            ) : null}
          </Link>
          <span className={cn("shrink-0 text-xs text-muted-foreground")}>
            {r.hint}
          </span>
        </li>
      ))}
    </ul>
  );
}
