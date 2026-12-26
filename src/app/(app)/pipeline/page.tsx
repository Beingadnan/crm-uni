import Link from "next/link";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { PageHeader } from "@/components/common/bits";
import { Board, type BoardCard } from "@/components/leads/Board";
import { Button } from "@/components/ui/button";
import { leads, statuses, teamMembers } from "@/db/schema";
import { fmtWhen } from "@/lib/format";
import { leadScope } from "@/lib/leadActions";
import { can } from "@/lib/permissions";
import { seesSource } from "@/lib/sourceAccess";
import { requireMember } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";
import { showsHeat } from "@/lib/score";

export const metadata = { title: "Admission Pipeline" };
const PER_COLUMN = 40;

export default async function Pipeline({ searchParams }: { searchParams: Promise<{ who?: string; outcomes?: string }> }) {
  const { me, db } = await requireMember();
  const src = seesSource(me);
  const cfg = await getSettings(db);
  const sp = await searchParams;
  const canTeam = can(me, "leads.view_all") || can(me, "leads.view_team") || can(me, "leads.view_branch");
  const mine = !canTeam || sp.who !== "all";
  const scope = mine ? eq(leads.ownerId, me.id) : await leadScope(db, me);
  const withOutcomes = sp.outcomes === "1";
  const sts = (await db.select().from(statuses).orderBy(asc(statuses.sort))).filter((s) => s.active && (s.kind === "pipeline" || withOutcomes));
  const keys = sts.map((s) => s.key);
  const stMap = new Map(sts.map((s) => [s.key, s]));
  const counts = await db
    .select({ key: leads.statusKey, n: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(scope, inArray(leads.statusKey, keys)))
    .groupBy(leads.statusKey);
  // Newest activity first, a fixed number per column.
  const ranked = db
    .select({ id: leads.id, rn: sql<number>`row_number() over (partition by ${leads.statusKey} order by ${leads.updatedAt} desc)`.as("rn") })
    .from(leads)
    .where(and(scope, inArray(leads.statusKey, keys)))
    .as("ranked");
  const rows = await db
    .select({ lead: leads })
    .from(leads)
    .innerJoin(ranked, eq(ranked.id, leads.id))
    .where(sql`${ranked.rn} <= ${PER_COLUMN}`)
    .orderBy(desc(leads.updatedAt));
  const team = await db.select({ id: teamMembers.id, name: teamMembers.name }).from(teamMembers);
  const who = new Map(team.map((t) => [t.id, t.name]));
  const now = new Date();
  const n = new Map(counts.map((c) => [c.key, c.n]));
  const cards: BoardCard[] = rows.map(({ lead: l }) => ({
    id: l.id,
    name: l.name,
    course: l.course ?? "",
    owner: l.ownerId ? who.get(l.ownerId) ?? "" : "Unassigned",
    next: l.nextFollowUpAt ? fmtWhen(l.nextFollowUpAt, now) : "",
    overdue: !!l.nextFollowUpAt && l.nextFollowUpAt.getTime() < now.getTime() - 15 * 60_000,
    high: l.priority === "high" || l.priority === "urgent",
    stage: l.statusKey,
    ...(src ? { source: l.source } : {}),
    score: showsHeat(l, stMap.get(l.statusKey)) ? l.score : null,
  }));
  const q = (o: Record<string, string>) => `/pipeline?${new URLSearchParams({ ...(sp.who ? { who: sp.who } : {}), ...(withOutcomes ? { outcomes: "1" } : {}), ...o })}`;

  return (
    <>
      <PageHeader title="Admission Pipeline" description="Drag a student to the next stage, or use the menu on the card. Each move is recorded with its date.">
        {canTeam ? (
          <div className="flex rounded-lg border p-0.5" role="group" aria-label="Whose">
            <Button asChild size="sm" variant={mine ? "secondary" : "ghost"}>
              <Link href={q({ who: "me" })}>Mine</Link>
            </Button>
            <Button asChild size="sm" variant={mine ? "ghost" : "secondary"}>
              <Link href={q({ who: "all" })}>Everyone I manage</Link>
            </Button>
          </div>
        ) : null}
        <Button asChild size="sm" variant="outline">
          <Link href={q({ outcomes: withOutcomes ? "" : "1" })}>{withOutcomes ? "Hide outcomes" : "Show outcomes"}</Link>
        </Button>
      </PageHeader>
      <Board
        columns={sts.map((s) => ({
          key: s.key,
          label: s.label,
          count: n.get(s.key) ?? 0,
          outcome: s.kind === "outcome",
          tone: s.tone,
          asksReason: s.isClosed && !s.isAdmitted,
          needsReason: s.needsReason,
        }))}
        reasons={cfg.closeReasons}
        cards={cards}
        canEdit={can(me, "leads.edit")}
      />
    </>
  );
}
