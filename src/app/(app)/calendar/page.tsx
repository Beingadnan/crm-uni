import Link from "next/link";
import { and, asc, eq, gte, inArray, lt, ne } from "drizzle-orm";
import { CalendarClock, ChevronLeft, ChevronRight, PhoneCall, Users } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { appointments, leads, statuses, teamMembers } from "@/db/schema";
import { visibleOwners } from "@/lib/leadActions";
import { requireMember } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Calendar" };

const IST = 330 * 60_000;
const DAY = 86_400_000;
const time = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
const head = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric" });
const monthName = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long", year: "numeric" });
const rangeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });

/** IST calendar day as a UTC-midnight Date, so day maths never shifts across time zones. */
const istDay = (d: Date) => new Date(Math.floor((d.getTime() + IST) / DAY) * DAY);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

type Item = { id: string; at: Date; kind: "appointment" | "follow_up"; title: string; sub: string; leadId: string; overdue: boolean; owner: string };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ view?: string; date?: string; who?: string }> }) {
  const { me, db } = await requireMember();
  const sp = await searchParams;
  const view = sp.view === "month" ? "month" : "week";
  const now = new Date();
  const today = istDay(now);
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? new Date(`${sp.date}T00:00:00Z`) : today;

  const owners = await visibleOwners(db, me);
  const team =
    owners === "all"
      ? await db.select({ id: teamMembers.id, name: teamMembers.name }).from(teamMembers).where(and(eq(teamMembers.active, true), ne(teamMembers.role, "partner"))).orderBy(asc(teamMembers.name))
      : owners.length
        ? await db.select({ id: teamMembers.id, name: teamMembers.name }).from(teamMembers).where(inArray(teamMembers.id, owners)).orderBy(asc(teamMembers.name))
        : [];
  const canSeeOthers = team.some((t) => t.id !== me.id);
  // People who don't take leads themselves (managers, admins) start on their team's calendar.
  const fallbackWho = !me.receivesLeads && canSeeOthers ? "team" : me.id;
  const who = sp.who === "team" && canSeeOthers ? "team" : team.some((t) => t.id === sp.who) ? sp.who! : sp.who === me.id ? me.id : fallbackWho;
  const ids = who === "team" ? team.map((t) => t.id) : [who];

  // Week starts Monday; month view shows the full weeks around the month.
  const weekStart = (d: Date) => new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY);
  let from: Date;
  let days: number;
  if (view === "week") {
    from = weekStart(anchor);
    days = 7;
  } else {
    const first = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1));
    from = weekStart(first);
    const last = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0));
    days = Math.ceil((last.getTime() - from.getTime()) / DAY / 7 + 1 / 7) * 7;
  }
  const start = new Date(from.getTime() - IST);
  const end = new Date(start.getTime() + days * DAY);

  const [appts, follows] = ids.length
    ? await Promise.all([
        db
          .select({ a: appointments, name: leads.name, owner: teamMembers.name })
          .from(appointments)
          .innerJoin(leads, eq(leads.id, appointments.leadId))
          .innerJoin(teamMembers, eq(teamMembers.id, appointments.ownerId))
          .where(and(inArray(appointments.ownerId, ids), gte(appointments.startsAt, start), lt(appointments.startsAt, end), ne(appointments.status, "cancelled")))
          .orderBy(asc(appointments.startsAt)),
        db
          .select({ id: leads.id, name: leads.name, at: leads.nextFollowUpAt, course: leads.course, stage: statuses.label, owner: teamMembers.name })
          .from(leads)
          .innerJoin(statuses, eq(statuses.key, leads.statusKey))
          .innerJoin(teamMembers, eq(teamMembers.id, leads.ownerId))
          .where(and(inArray(leads.ownerId, ids), eq(statuses.isClosed, false), gte(leads.nextFollowUpAt, start), lt(leads.nextFollowUpAt, end)))
          .orderBy(asc(leads.nextFollowUpAt))
          .limit(3000),
      ])
    : [[], []];

  const items: Item[] = [
    ...appts.map(({ a, name, owner }) => ({
      id: a.id,
      at: a.startsAt,
      kind: "appointment" as const,
      title: `${a.kind[0].toUpperCase()}${a.kind.slice(1)}: ${name}`,
      sub: `${a.durationMin} min${a.status === "done" ? ", done" : a.status === "no_show" ? ", no show" : ""}`,
      leadId: a.leadId,
      overdue: false,
      owner,
    })),
    ...follows.map((f) => ({ id: f.id, at: f.at!, kind: "follow_up" as const, title: f.name, sub: [f.stage, f.course].filter(Boolean).join(", "), leadId: f.id, overdue: f.at! < now, owner: f.owner })),
  ].sort((x, y) => x.at.getTime() - y.at.getTime());
  const byDay = new Map<string, Item[]>();
  for (const it of items) {
    const k = ymd(istDay(it.at));
    byDay.set(k, [...(byDay.get(k) ?? []), it]);
  }

  const step = view === "week" ? 7 * DAY : 0;
  const prev = view === "week" ? new Date(anchor.getTime() - step) : new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - 1, 1));
  const next = view === "week" ? new Date(anchor.getTime() + step) : new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 1));
  const href = (o: Record<string, string>) => {
    const p = new URLSearchParams({ view, date: ymd(anchor), who, ...o });
    return `/calendar?${p}`;
  };
  const title = view === "week" ? `${rangeFmt.format(from)} to ${rangeFmt.format(new Date(from.getTime() + 6 * DAY))}` : monthName.format(anchor);
  const showOwner = who === "team";

  return (
    <>
      <PageHeader title="Calendar" description={`${title}. Counselling sessions, calls and visits, with every follow-up that's due.`}>
        <Button asChild size="sm" variant="outline">
          <Link href={href({ date: ymd(today) })}>Today</Link>
        </Button>
      </PageHeader>
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center rounded-xl border bg-card p-0.5 shadow-card">
          <Button asChild size="icon" variant="ghost" aria-label="Previous">
            <Link href={href({ date: ymd(prev) })}>
              <ChevronLeft />
            </Link>
          </Button>
          <span className="px-2 text-sm font-semibold tabular">{title}</span>
          <Button asChild size="icon" variant="ghost" aria-label="Next">
            <Link href={href({ date: ymd(next) })}>
              <ChevronRight />
            </Link>
          </Button>
        </div>
        <nav aria-label="View" className="inline-flex rounded-xl border bg-card p-0.5 shadow-card">
          {(["week", "month"] as const).map((v) => (
            <Link key={v} href={href({ view: v })} aria-current={view === v ? "page" : undefined} className={cn("rounded-lg px-3 py-1 text-sm font-medium capitalize", view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
              {v}
            </Link>
          ))}
        </nav>
        {canSeeOthers ? (
          <form method="get" action="/calendar" className="ml-auto flex items-center gap-2">
            <input type="hidden" name="view" value={view} />
            <input type="hidden" name="date" value={ymd(anchor)} />
            <select name="who" defaultValue={who} className="h-9 rounded-md border bg-card px-2 text-sm" aria-label="Whose calendar">
              <option value={me.id}>My calendar</option>
              <option value="team">Everyone I look after</option>
              {team.filter((t) => t.id !== me.id).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <Button size="sm" variant="outline">
              Show
            </Button>
          </form>
        ) : null}
        <p className="flex w-full items-center gap-4 text-xs text-muted-foreground sm:w-auto">
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-[oklch(0.6_0.2_282)]" /> Appointment</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-[oklch(0.7_0.15_200)]" /> Follow-up</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-destructive" /> Overdue</span>
        </p>
      </div>

      <div className={cn("grid gap-2", view === "week" ? "grid-cols-1 md:grid-cols-7" : "grid-cols-7")}>
        {view === "month"
          ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <p key={d} className="px-1 text-xs font-medium text-muted-foreground">
                {d}
              </p>
            ))
          : null}
        {Array.from({ length: days }, (_, i) => {
          const d = new Date(from.getTime() + i * DAY);
          const k = ymd(d);
          const list = byDay.get(k) ?? [];
          const isToday = k === ymd(today);
          const outside = view === "month" && d.getUTCMonth() !== anchor.getUTCMonth();
          const shown = view === "month" ? list.slice(0, 3) : list;
          return (
            <section
              key={k}
              aria-label={head.format(d)}
              className={cn(
                "flex min-w-0 flex-col gap-1.5 rounded-2xl border bg-card/80 p-2 shadow-card",
                view === "week" ? "min-h-48" : "min-h-28",
                isToday && "ring-2 ring-primary/60",
                outside && "opacity-50",
              )}
            >
              <header className="flex items-center justify-between px-1">
                <Link href={`/calendar?${new URLSearchParams({ view: "week", date: k, who })}`} className={cn("text-xs font-semibold", isToday ? "text-primary" : "text-muted-foreground")}>
                  {view === "week" ? head.format(d) : d.getUTCDate()}
                </Link>
                {list.length ? <span className="rounded-full bg-muted px-1.5 text-[10px] font-semibold text-muted-foreground tabular">{list.length}</span> : null}
              </header>
              {shown.map((it) => (
                <Link
                  key={`${it.kind}-${it.id}`}
                  href={`/leads/${it.leadId}`}
                  style={{ "--h": it.kind === "appointment" ? 282 : it.overdue ? 20 : 200 } as React.CSSProperties}
                  className="hue-soft block rounded-lg px-2 py-1.5 text-xs transition-[filter] hover:brightness-95"
                >
                  <span className="flex items-center gap-1 font-semibold">
                    {it.kind === "appointment" ? <Users className="size-3 shrink-0" aria-hidden /> : it.overdue ? <CalendarClock className="size-3 shrink-0" aria-hidden /> : <PhoneCall className="size-3 shrink-0" aria-hidden />}
                    <span className="tabular">{time.format(it.at)}</span>
                  </span>
                  <span className="block truncate font-medium text-foreground">{it.title}</span>
                  {view === "week" ? <span className="block truncate opacity-80">{showOwner ? `${it.owner}, ` : ""}{it.sub}</span> : null}
                </Link>
              ))}
              {view === "month" && list.length > 3 ? (
                <Link href={`/calendar?${new URLSearchParams({ view: "week", date: k, who })}`} className="px-1 text-xs font-medium text-primary hover:underline">
                  +{list.length - 3} more
                </Link>
              ) : null}
            </section>
          );
        })}
      </div>
    </>
  );
}
