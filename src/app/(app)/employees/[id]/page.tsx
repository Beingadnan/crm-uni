import Link from "next/link";
import { WhatsAppIcon } from "@/components/common/WhatsAppIcon";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, gte, isNull, lt, sql, inArray } from "drizzle-orm";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  FileText,
  NotebookPen,
  Phone,
  Shuffle,
  StepForward,
} from "lucide-react";
import { PageHeader } from "@/components/common/bits";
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

      <section
        className="grid gap-4 rounded-2xl border bg-card p-4 shadow-card lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]"
        aria-label="Summary"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <PersonAvatar name={p.name} size={44} />
            <div className="flex flex-col gap-1">
              {pr ? <PresencePill state={pr.state} mins={pr.mins} /> : null}
              <p className="text-xs text-muted-foreground">
                {s.firstAt
                  ? `First activity ${timeFmt.format(s.firstAt)}, last ${timeFmt.format(s.lastAt!)}`
                  : "Nothing logged this day"}
              </p>
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-2 text-center sm:grid-cols-6 lg:grid-cols-3">
            {[
              ["Calls", s.calls],
              ["Answered", s.spoke],
              ["Talk time", s.talkSec ? talk(s.talkSec) : "–"],
              ["Students", s.leadsTouched],
              ["WhatsApp", s.whatsapp],
              ["Admissions", s.admissions],
            ].map(([k, v]) => (
              <div
                key={k as string}
                className="rounded-lg bg-muted/60 px-1 py-2"
              >
                <dt className="text-[11px] text-muted-foreground">{k}</dt>
                <dd className="font-semibold tabular">{v}</dd>
              </div>
            ))}
          </dl>
          <FlagList flags={flags} />
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">Calls by hour</p>
          <HourBars s={s} startHour={startHour} endHour={endHour} height={80} />
          <div className="flex justify-between text-[11px] text-muted-foreground tabular">
            <span>{p.workStart}</span>
            <span>{p.workEnd}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Longest stretch with nothing logged during the shift (breaks and
            meetings left out):{" "}
            <b className="text-foreground">{s.longestGapMin} min</b>. Most calls
            inside 5 minutes: <b className="text-foreground">{s.burst}</b>.
            Break: <b className="text-foreground">{s.breakMin} min</b>,
            meetings: <b className="text-foreground">{s.meetingMin} min</b>.
          </p>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section
          className="rounded-2xl border bg-card p-4 shadow-card"
          aria-label="What they did"
        >
          <SectionTitle title="What they did" count={log.length} />
          {log.length ? (
            <ol className="mt-3 flex flex-col">
              {log.map(({ a, name }) => {
                const k = KIND[a.type] ?? {
                  icon: FileText,
                  label: a.type.replace(/_/g, " "),
                };
                const Icon = k.icon;
                return (
                  <li
                    key={a.id}
                    className="grid grid-cols-[4.5rem_1.5rem_minmax(0,1fr)] items-start gap-2 border-b py-2 text-sm last:border-0"
                  >
                    <span className="text-xs text-muted-foreground tabular">
                      {timeFmt.format(a.createdAt)}
                    </span>
                    <Icon
                      className="mt-0.5 size-4 text-muted-foreground"
                      aria-label={k.label}
                    />
                    <div className="min-w-0">
                      <p>
                        <Link
                          href={`/leads/${a.leadId}`}
                          className="font-medium hover:underline"
                        >
                          {name}
                        </Link>{" "}
                        <span className="text-muted-foreground">
                          {a.type === "call" && a.outcome
                            ? `call, ${OUTCOME_LABEL[a.outcome].toLowerCase()}`
                            : k.label.toLowerCase()}
                          {a.type === "call" &&
                          (a.meta as { durationSec?: number } | null)
                            ?.durationSec
                            ? `, ${Math.round((a.meta as { durationSec: number }).durationSec / 60)} min`
                            : ""}
                        </span>
                      </p>
                      {a.body && a.type !== "status_change" ? (
                        <p className="line-clamp-2 text-xs text-muted-foreground">
                          {a.body}
                        </p>
                      ) : null}
                      {a.type === "status_change" && a.body ? (
                        <p className="text-xs text-muted-foreground">
                          {a.body}
                        </p>
                      ) : null}
                      {a.type === "call" &&
                      a.outcome === "spoke" &&
                      !a.body?.trim() ? (
                        <p className="text-xs text-warning">No note saved</p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              Nothing logged on this day.
            </p>
          )}
        </section>

        <div className="flex flex-col gap-6">
          <section
            className="rounded-2xl border bg-card p-4 shadow-card"
            aria-label="Open tasks"
          >
            <SectionTitle title="Open tasks" count={openTasks.length}>
              {canGive ? (
                <TaskDialog
                  people={taskPeople}
                  meId={me.id}
                  defaultAssignee={p.id}
                />
              ) : null}
            </SectionTitle>
            <TaskList rows={openTasks} empty="No open tasks." />
          </section>
          <section
            className="rounded-2xl border bg-card p-4 shadow-card"
            aria-label="Overdue now"
          >
            <SectionTitle title="Overdue now" count={s.overdueNow} />
            <StudentList
              rows={overdue.map((r) => ({
                ...r,
                hint: r.at ? `due ${fmtAgo(r.at)}` : "",
              }))}
              empty="No overdue follow-ups."
            />
          </section>
          <section
            className="rounded-2xl border bg-card p-4 shadow-card"
            aria-label="New, not called"
          >
            <SectionTitle title="New, not called yet" count={s.uncalledNew} />
            <StudentList
              rows={fresh.map((r) => ({
                ...r,
                hint: r.at ? `given ${fmtAgo(r.at)}` : "",
              }))}
              empty="Every new student has been called."
            />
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
