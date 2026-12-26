import Link from "next/link";
import { and, asc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { AlarmClock, CalendarClock, CheckCircle2, ListChecks, PauseCircle, PlayCircle } from "lucide-react";
import { Kpi } from "@/components/common/visual";
import { PageHeader } from "@/components/common/bits";
import { TaskDialog } from "@/components/tasks/TaskDialog";
import { TaskList } from "@/components/tasks/TaskList";
import { Button } from "@/components/ui/button";
import { tasks, teams } from "@/db/schema";
import { visibleOwners } from "@/lib/leadActions";
import { can } from "@/lib/permissions";
import { worksLeads } from "@/lib/nav";
import { requireMember } from "@/lib/server/session";
import { taskPeopleFor, taskRows } from "@/lib/tasks";
import { cn } from "@/lib/utils";
import { istAt, startOfIstDay } from "@/lib/time";

export const metadata = { title: "Tasks" };

const VIEWS = [
  ["today", "Today"],
  ["open", "All to do"],
  ["upcoming", "Upcoming"],
  ["overdue", "Overdue"],
  ["stuck", "Waiting or blocked"],
  ["week", "This week"],
  ["done", "Done (7 days)"],
] as const;

export default async function Tasks({ searchParams }: { searchParams: Promise<{ view?: string; who?: string; new?: string; q?: string }> }) {
  const { me, db } = await requireMember();
  const sp = await searchParams;
  const view = VIEWS.some(([k]) => k === sp.view) ? sp.view! : "today";
  const manager = can(me, "leads.assign");
  // People who only oversee start on their team's tasks.
  const who = manager && (sp.who === "team" || (!sp.who && !worksLeads(me))) ? "team" : "me";
  const now = new Date();
  const owners = who === "team" ? await visibleOwners(db, me) : [me.id];
  const people = owners === "all" ? undefined : inArray(tasks.assigneeId, owners.length ? owners : [me.id]);
  const active = inArray(tasks.status, ["open", "in_progress", "waiting", "blocked"]);
  const endOfDay = istAt(now, 24 * 60);
  const status =
    view === "done"
      ? and(eq(tasks.status, "done"), gte(tasks.doneAt, new Date(now.getTime() - 7 * 86_400_000)))
      : view === "overdue"
        ? and(active, lt(tasks.dueAt, now))
        : view === "today"
          ? and(active, lt(tasks.dueAt, endOfDay))
          : view === "upcoming"
            ? and(active, gte(tasks.dueAt, endOfDay))
            : view === "stuck"
              ? inArray(tasks.status, ["waiting", "blocked"])
              : active;
  const allRows = await taskRows(db, me, and(view === "week" ? and(active, lt(tasks.dueAt, istAt(now, 24 * 60, 7))) : status, who === "me" ? eq(tasks.assigneeId, me.id) : and(people, ne(tasks.status, "cancelled"))));
  // Search by task number, title, student or person.
  const term = (sp.q ?? "").trim().toLowerCase().slice(0, 80);
  const rows = term ? allRows.filter((t) => `t-${t.ref}` === term.replace(/\s/g, "") || String(t.ref) === term || t.title.toLowerCase().includes(term) || (t.leadName ?? "").toLowerCase().includes(term) || (t.assignee ?? "").toLowerCase().includes(term)) : allRows;
  // Week planner: the next 7 days, one group per day (overdue first).
  const dayKey = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const todayKey = dayKey(now.toISOString());
  const weekDays = view === "week" ? [...new Set(rows.map((t) => (dayKey(t.dueAt) < todayKey ? "overdue" : dayKey(t.dueAt))))].sort((a, b) => (a === "overdue" ? -1 : b === "overdue" ? 1 : a.localeCompare(b))) : [];
  const dayLabel = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "long", day: "numeric", month: "short" });
  const q = (o: Record<string, string>) => `/tasks?${new URLSearchParams({ view, who, ...o })}`;
  const taskPeople = await taskPeopleFor(db, me);
  const scopeWho = who === "me" ? eq(tasks.assigneeId, me.id) : people;
  const [sum] = await db
    .select({
      open: sql<number>`count(*) filter (where ${tasks.status} in ('open','in_progress','waiting','blocked'))::int`,
      doing: sql<number>`count(*) filter (where ${tasks.status} = 'in_progress')::int`,
      stuck: sql<number>`count(*) filter (where ${tasks.status} in ('waiting','blocked'))::int`,
      overdue: sql<number>`count(*) filter (where ${tasks.status} in ('open','in_progress','waiting','blocked') and ${tasks.dueAt} < ${now})::int`,
      dueToday: sql<number>`count(*) filter (where ${tasks.status} in ('open','in_progress','waiting','blocked') and ${tasks.dueAt} < ${endOfDay})::int`,
      doneToday: sql<number>`count(*) filter (where ${tasks.status} = 'done' and ${tasks.doneAt} >= ${startOfIstDay(now)})::int`,
    })
    .from(tasks)
    .where(scopeWho);
  const myTeams = manager ? await db.select({ id: teams.id, name: teams.name, leaderId: teams.leaderId }).from(teams).orderBy(asc(teams.name)) : [];
  const giveTeams = myTeams.filter((t) => owners === "all" || can(me, "team.manage") || t.leaderId === me.id);

  return (
    <>
      <PageHeader title="Tasks" description="Work given to you or your team, with reminders before it's due. Ticking a task about a student adds it to their history.">
        <TaskDialog
          people={taskPeople}
          meId={me.id}
          teams={giveTeams.map((t) => ({ id: t.id, name: t.name }))}
          initialTitle={sp.new ? String(sp.new).slice(0, 120) : undefined}
          trigger={
            <Button size="sm" className="bg-brand text-brand-foreground hover:bg-brand/90">
              New task
            </Button>
          }
        />
      </PageHeader>
      <section aria-label="Task numbers" className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Kpi label="To do" value={sum.open} icon={ListChecks} href={q({ view: "open" })} />
        <Kpi label="Due today" value={sum.dueToday} icon={CalendarClock} href={q({ view: "today" })} />
        <Kpi label="In progress" value={sum.doing} icon={PlayCircle} href={q({ view: "open" })} />
        <Kpi label="Overdue" value={sum.overdue} icon={AlarmClock} tone={sum.overdue ? "alert" : undefined} href={q({ view: "overdue" })} />
        <Kpi label="Waiting or blocked" value={sum.stuck} icon={PauseCircle} href={q({ view: "stuck" })} />
        <Kpi label="Done today" value={sum.doneToday} icon={CheckCircle2} href={q({ view: "done" })} />
      </section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Show" className="flex flex-wrap gap-2">
          {VIEWS.map(([k, label]) => (
            <Link key={k} href={q({ view: k })} className={cn("rounded-full border px-3 py-1 text-sm", view === k ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent")}>
              {label}
            </Link>
          ))}
        </nav>
        {manager ? (
          <nav aria-label="Whose" className="flex gap-1 rounded-lg border bg-card p-1 text-sm">
            {[
              ["me", "Mine"],
              ["team", "My team"],
            ].map(([k, label]) => (
              <Link key={k} href={q({ who: k })} className={cn("rounded-md px-3 py-1", who === k ? "bg-primary text-primary-foreground" : "hover:bg-accent")}>
                {label}
              </Link>
            ))}
          </nav>
        ) : null}
      </div>
      <form method="get" className="flex gap-2">
        <input type="hidden" name="view" value={view} />
        <input type="hidden" name="who" value={who} />
        <input name="q" defaultValue={sp.q ?? ""} placeholder="Search task number, title, student or person" className="h-9 min-w-60 flex-1 rounded-md border bg-card px-3 text-sm" aria-label="Search tasks" />
        <button className="h-9 rounded-md border bg-card px-4 text-sm font-medium hover:bg-accent">Search</button>
      </form>
      {view === "week" ? (
        weekDays.length ? (
          weekDays.map((d) => (
            <section key={d} className="rounded-2xl border bg-card px-4 pt-3 shadow-card" aria-label={d}>
              <h2 className={cn("text-sm font-semibold", d === "overdue" && "text-destructive")}>{d === "overdue" ? "Overdue" : d === todayKey ? "Today" : dayLabel.format(new Date(`${d}T00:00:00Z`))}</h2>
              <TaskList rows={rows.filter((t) => (d === "overdue" ? dayKey(t.dueAt) < todayKey : dayKey(t.dueAt) === d))} people={manager ? taskPeople : []} showAssignee={who === "team"} empty="" />
            </section>
          ))
        ) : (
          <p className="rounded-2xl border bg-card p-6 text-center text-sm text-muted-foreground">Nothing due in the next 7 days.</p>
        )
      ) : (
      <section className="rounded-2xl border bg-card px-4 shadow-card">
        <TaskList rows={rows} people={manager ? taskPeople : []} showAssignee={who === "team"} empty={view === "stuck" ? "Nothing waiting or blocked." : view === "done" ? "Nothing finished in the last 7 days." : view === "overdue" ? "Nothing overdue." : view === "today" ? "Nothing due today." : "No tasks. Add one with New task."} />
      </section>
      )}
    </>
  );
}
