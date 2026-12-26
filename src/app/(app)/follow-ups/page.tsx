import Link from "next/link";
import { and, asc, eq, gte, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import { CalendarClock } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/common/bits";
import { LeadCard } from "@/components/leads/LeadCard";
import { Button } from "@/components/ui/button";
import { leads, statuses, teamMembers } from "@/db/schema";
import { leadScope } from "@/lib/leadActions";
import { can } from "@/lib/permissions";
import { maskLead, redactLead, seesPhone, seesSource } from "@/lib/sourceAccess";
import { requireMember } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";
import { istAt, startOfIstDay } from "@/lib/time";

export const metadata = { title: "Follow-Ups" };

const TABS = [
  ["overdue", "Overdue"],
  ["today", "Today"],
  ["tomorrow", "Tomorrow"],
  ["week", "Next 7 days"],
] as const;

export default async function FollowUps({ searchParams }: { searchParams: Promise<{ view?: string; who?: string }> }) {
  const { me, db } = await requireMember();
  const sp = await searchParams;
  const view = TABS.some((t) => t[0] === sp.view) ? sp.view! : "today";
  const team = sp.who === "team" && (can(me, "leads.view_all") || can(me, "leads.view_team") || can(me, "leads.view_branch"));
  const now = new Date();
  const d0 = startOfIstDay(now);
  const d1 = istAt(now, 24 * 60);
  const d2 = istAt(now, 0, 2);
  const d7 = istAt(now, 0, 8);
  const range: Record<string, SQL | undefined> = {
    overdue: lt(leads.nextFollowUpAt, new Date(now.getTime() - 15 * 60_000)),
    today: and(gte(leads.nextFollowUpAt, d0), lt(leads.nextFollowUpAt, d1)),
    tomorrow: and(gte(leads.nextFollowUpAt, d1), lt(leads.nextFollowUpAt, d2)),
    week: and(gte(leads.nextFollowUpAt, d1), lt(leads.nextFollowUpAt, d7)),
  };
  const scope = team ? await leadScope(db, me) : eq(leads.ownerId, me.id);
  const base = and(scope, eq(statuses.isClosed, false), isNotNull(leads.nextFollowUpAt));
  const [rows, counts, cfg, ppl] = await Promise.all([
    db
      .select({ lead: leads, st: statuses })
      .from(leads)
      .innerJoin(statuses, eq(statuses.key, leads.statusKey))
      .where(and(base, range[view]))
      .orderBy(asc(leads.nextFollowUpAt))
      .limit(300),
    Promise.all(
      TABS.map(async ([k]) => {
        const [{ n }] = await db
          .select({ n: sql<number>`count(*)::int` })
          .from(leads)
          .innerJoin(statuses, eq(statuses.key, leads.statusKey))
          .where(and(base, range[k]));
        return [k, n] as const;
      }),
    ),
    getSettings(db),
    db.select({ id: teamMembers.id, name: teamMembers.name }).from(teamMembers),
  ]);
  const n = Object.fromEntries(counts);
  const who = new Map(ppl.map((p) => [p.id, p.name]));
  const href = (v: string, w = sp.who) => `/follow-ups?view=${v}${w ? `&who=${w}` : ""}`;
  const canTeam = can(me, "leads.view_all") || can(me, "leads.view_team") || can(me, "leads.view_branch");

  return (
    <>
      <PageHeader title="Follow-Ups" description="Every open lead has a next follow-up. Log the call and the next one is set.">
        {canTeam ? (
          <div className="flex rounded-lg border p-0.5" role="group" aria-label="Whose">
            <Button asChild size="sm" variant={team ? "ghost" : "secondary"}>
              <Link href={href(view, "")}>Mine</Link>
            </Button>
            <Button asChild size="sm" variant={team ? "secondary" : "ghost"}>
              <Link href={href(view, "team")}>Everyone I manage</Link>
            </Button>
          </div>
        ) : null}
      </PageHeader>
      <nav className="flex flex-wrap gap-2" aria-label="When">
        {TABS.map(([k, label]) => (
          <Button key={k} asChild size="sm" variant={view === k ? "default" : "outline"}>
            <Link href={href(k)} aria-current={view === k ? "page" : undefined}>
              {label}
              <span className={k === "overdue" && n[k] ? "rounded-full bg-destructive px-1.5 text-xs text-white" : "text-xs opacity-70"}>{n[k]}</span>
            </Link>
          </Button>
        ))}
      </nav>
      {rows.length === 0 ? (
        <EmptyState title={view === "overdue" ? "Nothing overdue" : "No follow-ups here"} icon={CalendarClock} />
      ) : (
        <div className="divide-y overflow-hidden rounded-xl border bg-card shadow-card">
          {rows.map(({ lead, st }) => (
            <LeadCard
              key={lead.id}
              lead={maskLead(redactLead(lead, seesSource(me)), seesPhone(me))}
              stage={st}
              now={now}
              messages={cfg.messageTemplates}
              counsellor={me.name}
              ownerName={team ? (lead.ownerId ? who.get(lead.ownerId) ?? null : null) : undefined}
              canEdit={can(me, "leads.edit")}
              showSource={seesSource(me)}
              snooze
            />
          ))}
        </div>
      )}
    </>
  );
}
