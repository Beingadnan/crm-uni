import { canSendCampaigns } from "@/lib/outreach";
import Link from "next/link";
import { OUTCOME_LABEL } from "@/lib/format";
import { asc, desc, isNotNull, isNull, sql } from "drizzle-orm";
import { AlarmClock, ArrowUpRight, ChevronDown, Columns3, CopyCheck, Download, MoreHorizontal, PhoneMissed, Plus, Search, SlidersHorizontal, Sparkles, Upload, UserX, type LucideIcon } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { isOnline } from "@/lib/presence";
import { PageHeader } from "@/components/common/bits";
import { NativeSelect } from "@/components/common/NativeSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { DB } from "@/db";
import { leads, sourceEnum, statuses, teamMembers, teams } from "@/db/schema";
import { fmtWhen, formatPhoneSafe } from "@/lib/format";
import { sourceLabel } from "@/lib/intake";
import { visibleOwners } from "@/lib/leadActions";
import { can, type Actor } from "@/lib/permissions";
import { workloadLabel, workloadOf } from "@/lib/members";
import { maskDigits, seesPhone, seesSource } from "@/lib/sourceAccess";
import { getSettings } from "@/lib/settings";
import { showsHeat } from "@/lib/score";
import { leadWhere, type LeadFilters } from "@/lib/server/leadQuery";
import { cn } from "@/lib/utils";
import { LeadsTable, type Row } from "./LeadsTable";
import { startOfIstDay } from "@/lib/time";

const PAGE = 50;

/** A counsellor's own list, split by what to do today so new leads don't drown in old ones. */
const MINE_VIEWS: [string, string, string][] = [
  ["today", "New today", "Leads given to you today. Call these first."],
  ["followups", "Follow-ups due", "Older students whose follow-up time has come."],
  ["new", "Not called yet", "Every student you have not called yet, from any day."],
  ["untouched", "Quiet 3+ days", "No calls or notes for 3 days or more."],
  ["applying", "Applying", "Students with an application in progress."],
  ["junk", "Junk", "Put aside as junk. Call these when you have time; set a new stage if one turns out real."],
  ["all", "All my leads", "Everyone you are working with. Admitted students are under My Admissions."],
];

/** The few lists a manager checks most; the rest sit under "More views". */
const ALL_VIEWS: [string, string][] = [
  ["open", "Open"],
  ["today", "New today"],
  ["unassigned", "Waiting"],
  ["overdue", "Overdue"],
  ["hot", "Hot"],
  ["applying", "Applying"],
  ["lost", "Not converted"],
  ["junk", "Junk"],
  ["all", "All"],
];
const MORE_VIEWS: [string, string][] = [
  ["late", "First call late"],
  ["due", "Due now"],
  ["new", "Never called"],
  ["waiting", "Waiting over 1 hour"],
  ["untouched", "Quiet 3+ days"],
  ["repeat", "Repeat enquiries"],
];

export async function LeadsPage({ me, db, f: input, mine, title }: { me: Actor; db: DB; f: LeadFilters; mine: boolean; title?: string }) {
  const cfg = await getSettings(db);
  // Filtering by source or campaign would reveal it, so those filters are owner-only too.
  const src = seesSource(me);
  const phoneOk = seesPhone(me);
  const f: LeadFilters = { ...input };
  // My Leads opens on today's new leads, or on due follow-ups when nothing new came in.
  if (mine && !f.view && !f.q && !f.stage) {
    const [{ c }] = await db.select({ c: sql<number>`count(*)::int` }).from(leads).where(await leadWhere(db, me, { view: "today" }, { mine }));
    f.view = c ? "today" : "followups";
  }
  // Managers open on the students still being worked, not the whole history.
  if (!mine && !f.view) f.view = "open";
  if (!src) {
    delete f.source;
    delete f.campaign;
  }
  const where = await leadWhere(db, me, f, { mine });
  const page = Math.max(1, Number(f.page) || 1);
  const now = new Date();
  const order =
    f.sort === "next"
      ? [asc(sql`${leads.nextFollowUpAt} nulls last`)]
      : f.sort === "old"
        ? [asc(leads.createdAt)]
        : f.sort === "score"
          ? [desc(leads.score), desc(leads.lastEnquiryAt)]
          : f.sort === "priority"
            ? [asc(leads.priority), asc(sql`${leads.nextFollowUpAt} nulls last`)]
            : f.sort === "contacted"
              ? [asc(sql`${leads.lastActivityAt} nulls first`)]
              : f.sort === "updated"
                ? [desc(leads.updatedAt)]
                : [desc(leads.lastEnquiryAt)];
  const owners = await visibleOwners(db, me);
  const [rows, [{ n }], sts, team, campaigns] = await Promise.all([
    db.select().from(leads).where(where).orderBy(...order).limit(PAGE).offset((page - 1) * PAGE),
    db.select({ n: sql<number>`count(*)::int` }).from(leads).where(where),
    db.select().from(statuses).orderBy(asc(statuses.sort)),
    db.select().from(teamMembers).where(isNull(teamMembers.deletedAt)).orderBy(asc(teamMembers.name)),
    src ? db.selectDistinct({ c: leads.campaign }).from(leads).where(isNotNull(leads.campaign)).orderBy(asc(leads.campaign)).limit(200) : Promise.resolve([]),
  ]);
  const st = new Map(sts.map((s) => [s.key, s]));
  const VIEWS: [string, string][] = mine
    ? MINE_VIEWS.map(([k, l]) => [k, l])
    : ALL_VIEWS.filter(([k]) => (k === "unassigned" || k === "waiting" ? can(me, "leads.assign") : true));
  const viewHint = mine ? MINE_VIEWS.find(([k]) => k === f.view)?.[2] : undefined;
  const dayStart = startOfIstDay(now);
  // Every tab count (and, for managers, the attention tiles) in one query instead of one per tab.
  const countWheres = await Promise.all([
    ...VIEWS.map(([k]) => leadWhere(db, me, { ...f, view: k || undefined }, { mine })),
    ...(mine ? [] : (["unassigned", "late", "overdue", "today"] as const).map((k) => leadWhere(db, me, { view: k }, { mine }))),
  ]);
  const [countRow] = await db
    .select(Object.fromEntries(countWheres.map((w, i) => [`c${i}`, sql<number>`(count(*) filter (where ${w ?? sql`true`}))::int`])))
    .from(leads);
  const counted = countWheres.map((_, i) => Number((countRow as Record<string, number>)[`c${i}`] ?? 0));
  const viewCounts = counted.slice(0, VIEWS.length);
  const who = new Map(team.map((t) => [t.id, t.name]));
  const teamList = await db.select({ id: teams.id, name: teams.name, leaderId: teams.leaderId }).from(teams).orderBy(asc(teams.name));
  const teamOf = new Map(team.map((t) => [t.id, teamList.find((x) => x.id === t.teamId)?.name ?? null]));
  const visibleTeam = team.filter((t) => t.role !== "partner" && (owners === "all" || owners.includes(t.id)));
  const assignable = visibleTeam.filter((t) => t.active);
  const load = can(me, "leads.assign") ? await workloadOf(db, assignable.map((t) => t.id)) : new Map();
  const showOwner = !mine;
  // Manager view: what needs a look right now, across everything they can see (not the current filters).
  const attention = mine ? null : counted.slice(VIEWS.length);
  const counsellors = !mine && can(me, "leads.assign") ? assignable.filter((t) => t.receivesLeads) : [];
  const signedIn = counsellors.filter((t) => isOnline(t, now)).length;
  const filtered = Object.keys(f).some((k) => k !== "view" && k !== "page");
  const lastCalls = rows.length
    ? new Map(
        (
          (await db.execute(
            sql`select distinct on (lead_id) lead_id, outcome from activities where type = 'call' and lead_id in (${sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `)}) order by lead_id, created_at desc`,
          )) as unknown as { rows: { lead_id: string; outcome: string }[] }
        ).rows.map((r) => [r.lead_id, r.outcome]),
      )
    : new Map<string, string>();
  const data: Row[] = rows.map((l) => {
    const s = st.get(l.statusKey);
    return {
      id: l.id,
      ref: l.ref,
      name: l.name,
      phone: formatPhoneSafe(phoneOk ? l.phone : maskDigits(l.phone)) || l.email || "",
      mobile: phoneOk ? l.phone : maskDigits(l.phone),
      course: l.course ?? "",
      source: src ? l.source : "other",
      campaign: src ? (l.campaign ?? "") : "",
      stage: { key: l.statusKey, label: s?.label ?? l.statusKey, tone: s?.tone ?? "neutral" },
      owner: l.ownerId ? who.get(l.ownerId) ?? null : null,
      team: l.ownerId ? (teamOf.get(l.ownerId) ?? null) : null,
      lastContact: l.lastActivityAt ? fmtWhen(l.lastActivityAt, now) : "",
      lastCall: lastCalls.get(l.id) ? (OUTCOME_LABEL as Record<string, string>)[lastCalls.get(l.id)!] ?? null : null,
      next: s?.isClosed ? "" : fmtWhen(l.nextFollowUpAt, now),
      overdue: !s?.isClosed && !!l.nextFollowUpAt && l.nextFollowUpAt.getTime() < now.getTime() - 15 * 60_000,
      received: fmtWhen(l.createdAt, now),
      priority: l.priority,
      repeats: l.enquiryCount,
      score: showsHeat(l, s) ? l.score : null,
      closed: !!s?.isClosed,
      tags: l.tags,
      reason: s?.isClosed ? l.closeReason : null,
      newToday: !!l.assignedAt && l.assignedAt >= dayStart && !s?.isClosed,
    };
  });
  const base = mine ? "/my-leads" : "/leads";
  const qs = (extra: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...f, ...extra })) if (v !== undefined && v !== "") p.set(k, String(v));
    return `?${p}`;
  };

  return (
    <>
      <PageHeader title={title ?? (mine ? "My Leads" : me.role === "team_leader" ? "Team Leads" : can(me, "leads.view_all") ? "All Leads" : "Leads")} description={`${n.toLocaleString("en-IN")} student${n === 1 ? "" : "s"} in this view`}>
        {can(me, "leads.export") || !mine ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" aria-label="More actions">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {can(me, "leads.export") ? (
                <DropdownMenuItem asChild>
                  <a href={`/api/export${qs({ page: undefined, ...(mine ? { mine: "1" } : {}) })}`}>
                    <Download /> Export this list (CSV)
                  </a>
                </DropdownMenuItem>
              ) : null}
              {!mine ? (
                <DropdownMenuItem asChild>
                  <Link href="/pipeline">
                    <Columns3 /> Pipeline board
                  </Link>
                </DropdownMenuItem>
              ) : null}
              {can(me, "leads.delete") && !mine ? (
                <DropdownMenuItem asChild>
                  <Link href="/leads/duplicates">
                    <CopyCheck /> Find duplicates
                  </Link>
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {can(me, "leads.import") && !mine ? (
          <Button asChild variant="outline" size="sm">
            <Link href="/import">
              <Upload /> Upload leads
            </Link>
          </Button>
        ) : null}
        {can(me, "leads.edit") ? (
          <Button asChild size="sm" className="bg-brand text-brand-foreground hover:bg-brand/90">
            <Link href="/leads/new">
              <Plus /> Add lead
            </Link>
          </Button>
        ) : null}
      </PageHeader>

      {attention ? (
        <section aria-label="Needs your attention" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(
            [
              can(me, "leads.assign")
                ? { k: "unassigned", label: "Waiting for a counsellor", c: attention[0], hint: counsellors.length ? `${signedIn} of ${counsellors.length} counsellors signed in now` : "No counsellors take leads yet", Icon: UserX }
                : null,
              { k: "late", label: "First call late", c: attention[1], hint: "New students not called in time", Icon: PhoneMissed },
              { k: "overdue", label: "Follow-ups overdue", c: attention[2], hint: "Promised call times that have passed", Icon: AlarmClock },
              { k: "today", label: "New today", c: attention[3], hint: "Students who came in today", Icon: Sparkles },
            ] satisfies ({ k: string; label: string; c: number; hint: string; Icon: LucideIcon } | null)[]
          )
            .filter((x) => x !== null)
            .map(({ k, label, c, hint, Icon }) => {
              const bad = k !== "today" && c > 0;
              return (
                <Link
                  key={k}
                  href={`${base}?view=${k}`}
                  aria-current={f.view === k ? "page" : undefined}
                  className={cn(
                    "group flex items-start justify-between gap-2 rounded-xl border bg-card p-3 shadow-card sm:p-4 transition-colors hover:border-foreground/20 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    f.view === k && "border-primary",
                    bad && "border-destructive/30",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block text-sm text-muted-foreground">{label}</span>
                    <span className={cn("mt-1 block text-2xl font-semibold tabular", bad && "text-destructive")}>{c.toLocaleString("en-IN")}</span>
                    <span className="mt-1 hidden text-xs text-muted-foreground sm:block">{hint}</span>
                  </span>
                  <Icon className={cn("size-5 shrink-0 text-muted-foreground", bad && "text-destructive")} aria-hidden />
                </Link>
              );
            })}
        </section>
      ) : null}

      {counsellors.length ? (
        <section aria-labelledby="who-h" className="flex flex-col gap-2">
          <h2 id="who-h" className="text-sm font-medium text-muted-foreground">
            Your counsellors
          </h2>
          <ul className="flex flex-wrap gap-2">
            {counsellors.map((t) => {
              const on = isOnline(t, now);
              const w = load.get(t.id);
              const picked = f.owner === t.id;
              return (
                <li key={t.id}>
                  <Link
                    href={picked ? `${base}?view=${f.view ?? "open"}` : `${base}?view=${f.view ?? "open"}&owner=${t.id}`}
                    aria-pressed={picked}
                    title={on ? "Signed in and on shift: getting new leads" : "Not signed in or off shift: no new leads"}
                    className={cn(
                      "inline-flex min-h-10 items-center gap-2 rounded-full border bg-card px-3 text-sm transition-colors hover:border-foreground/20 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      picked && "border-primary bg-accent",
                    )}
                  >
                    <span className={cn("size-2 rounded-full", on ? "bg-success" : "bg-muted-foreground/40")} aria-hidden />
                    <span className="font-medium">{t.name}</span>
                    <span className="text-muted-foreground tabular">{w?.open ?? 0} open</span>
                    {w?.overdue ? <span className="rounded bg-danger-soft px-1.5 text-xs text-destructive tabular">{w.overdue} overdue</span> : null}
                    <span className="sr-only">{on ? ", signed in" : ", not signed in"}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <nav aria-label="Views" className="-mb-2 flex gap-1 overflow-x-auto border-b">
        {VIEWS.map(([k, l], i) => {
          const active = (f.view ?? "") === k;
          return (
            <Link
              key={k}
              href={`${base}${qs({ view: k || undefined, page: undefined })}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                "-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 pb-2.5 text-sm transition-colors",
                active ? "border-brand font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {l}
              <span className={cn("rounded-md px-1.5 text-xs tabular", active ? "bg-brand-soft" : "bg-muted", (k === "overdue" || k === "late") && viewCounts[i] ? "bg-danger-soft text-destructive" : "")}>
                {viewCounts[i].toLocaleString("en-IN")}
              </span>
            </Link>
          );
        })}
        {!mine ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              className={cn(
                "-mb-px flex shrink-0 items-center gap-1 border-b-2 px-3 pb-2.5 text-sm",
                MORE_VIEWS.some(([k]) => k === f.view) ? "border-brand font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {MORE_VIEWS.find(([k]) => k === f.view)?.[1] ?? "More views"} <ChevronDown className="size-3.5" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {MORE_VIEWS.filter(([k]) => k !== "waiting" || can(me, "leads.assign")).map(([k, l]) => (
                <DropdownMenuItem key={k} asChild>
                  <Link href={`${base}${qs({ view: k, page: undefined })}`}>{l}</Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Link href="/admissions" className="-mb-px flex shrink-0 items-center gap-1.5 border-b-2 border-transparent px-3 pb-2.5 text-sm text-muted-foreground hover:text-foreground">
          {mine ? "My Admissions" : "Admissions"} <ArrowUpRight className="size-3.5" aria-hidden />
        </Link>
      </nav>
      {viewHint ? <p className="-mt-1 text-sm text-muted-foreground">{viewHint}</p> : null}

      <form method="get" role="search" aria-label="Filter leads" className="flex flex-col gap-3">
        {f.view ? <input type="hidden" name="view" value={f.view} /> : null}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input name="q" defaultValue={f.q} placeholder="Search name, mobile, email, course or #number" aria-label="Search" className="bg-card pl-9" />
          </div>
          <NativeSelect name="stage" defaultValue={f.stage ?? ""} aria-label="Stage" className="w-44 bg-card">
            <option value="">Any stage</option>
            {sts.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
          {showOwner ? (
            <NativeSelect name="owner" defaultValue={f.owner ?? ""} aria-label="Counsellor" className="w-44 bg-card">
              <option value="">Any counsellor</option>
              {can(me, "leads.assign") ? <option value="none">Nobody yet (waiting)</option> : null}
              {visibleTeam.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </NativeSelect>
          ) : null}
          {src ? (
            <NativeSelect name="source" defaultValue={f.source ?? ""} aria-label="Source" className="w-44 bg-card">
              <option value="">Any source</option>
              {sourceEnum.enumValues.map((s) => (
                <option key={s} value={s}>
                  {sourceLabel(s)}
                </option>
              ))}
            </NativeSelect>
          ) : null}
          <Button type="submit" size="sm">
            Apply
          </Button>
          {filtered ? (
            <Button asChild variant="ghost" size="sm">
              <Link href={`${base}${f.view ? `?view=${f.view}` : ""}`}>Clear filters</Link>
            </Button>
          ) : null}
        </div>
        <details className="group" open={!!(f.priority || f.campaign || f.course || f.from || f.to || f.sort || f.tag || f.heat || f.reason || f.team)}>
          <summary className="inline-flex cursor-pointer items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <SlidersHorizontal className="size-3.5" aria-hidden /> More filters
          </summary>
          <div className="mt-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
            <NativeSelect name="heat" defaultValue={f.heat ?? ""} aria-label="Hot, warm or cold" className="bg-card">
              <option value="">Hot, warm or cold</option>
              <option value="hot">Hot</option>
              <option value="warm">Warm</option>
              <option value="cold">Cold</option>
            </NativeSelect>
            {cfg.tags.length ? (
              <NativeSelect name="tag" defaultValue={f.tag ?? ""} aria-label="Tag" className="bg-card">
                <option value="">Any tag</option>
                {cfg.tags.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </NativeSelect>
            ) : null}
            <NativeSelect name="reason" defaultValue={f.reason ?? ""} aria-label="Reason lost" className="bg-card">
              <option value="">Any reason lost</option>
              {cfg.closeReasons.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </NativeSelect>
            <NativeSelect name="priority" defaultValue={f.priority ?? ""} aria-label="Priority" className="bg-card">
              <option value="">Any priority</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </NativeSelect>
            {src ? (
              <NativeSelect name="campaign" defaultValue={f.campaign ?? ""} aria-label="Campaign" className="bg-card">
                <option value="">Any campaign</option>
                {campaigns.map((c) => (
                  <option key={c.c} value={c.c!}>
                    {c.c}
                  </option>
                ))}
              </NativeSelect>
            ) : null}
            <Input name="course" defaultValue={f.course} placeholder="Course" aria-label="Course" className="bg-card" />
            {!mine && teamList.length > 1 ? (
              <NativeSelect name="team" defaultValue={f.team ?? ""} aria-label="Team" className="bg-card">
                <option value="">All teams</option>
                {teamList.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </NativeSelect>
            ) : null}
            <Input type="date" name="from" defaultValue={f.from} aria-label="Received from" className="bg-card" />
            <Input type="date" name="to" defaultValue={f.to} aria-label="Received to" className="bg-card" />
            <NativeSelect name="sort" defaultValue={f.sort ?? ""} aria-label="Sort" className="bg-card">
              <option value="">Latest enquiry first</option>
              <option value="next">Next follow-up first</option>
              <option value="old">Oldest first</option>
              <option value="score">Hottest first</option>
              <option value="priority">Priority first</option>
              <option value="contacted">Longest since last contact</option>
              <option value="updated">Recently updated</option>
            </NativeSelect>
          </div>
        </details>
      </form>

      {n === 0 && !mine && !filtered && (f.view === "open" || f.view === "all") ? (
        <section className="flex flex-col items-start gap-3 rounded-xl border border-dashed bg-card p-6">
          <h2 className="text-lg">No students yet</h2>
          <p className="max-w-prose text-sm text-muted-foreground">
            New enquiries arrive here by themselves from your Meta lead forms, the website and Google lead forms once they are connected, and from partners. Each one goes to a signed-in counsellor. To bring in an existing list, upload an Excel or CSV file.
          </p>
          <div className="flex flex-wrap gap-2">
            {can(me, "leads.import") ? (
              <Button asChild size="sm">
                <Link href="/import">
                  <Upload /> Upload leads
                </Link>
              </Button>
            ) : null}
            {can(me, "leads.edit") ? (
              <Button asChild size="sm" variant="outline">
                <Link href="/leads/new">
                  <Plus /> Add one lead
                </Link>
              </Button>
            ) : null}
            {can(me, "settings.manage") ? (
              <Button asChild size="sm" variant="ghost">
                <Link href="/integrations">Connect lead sources</Link>
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}

      <LeadsTable
        showSource={src}
        rows={data}
        showOwner={showOwner}
        people={assignable.map((t) => ({ id: t.id, label: workloadLabel(t.name, load.get(t.id)) }))}
        teams={can(me, "leads.assign") ? teamList.filter((t) => owners === "all" || t.leaderId === me.id || assignable.some((p) => p.teamId === t.id)).map((t) => ({ id: t.id, name: t.name })) : []}
        stages={sts.filter((s) => s.active).map((s) => ({ key: s.key, label: s.label, needsReason: s.needsReason, closes: s.isClosed && !s.isAdmitted }))}
        reasons={cfg.closeReasons}
        tags={cfg.tags}
        canAssign={can(me, "leads.assign")}
        canEdit={can(me, "leads.edit")}
        canDelete={can(me, "leads.delete")}
        canCampaign={canSendCampaigns(me)}
      />

      {n > PAGE ? (
        <nav className="flex items-center gap-3" aria-label="Pages">
          {page > 1 ? (
            <Button asChild variant="outline" size="sm">
              <Link href={qs({ page: page - 1 })}>Previous</Link>
            </Button>
          ) : null}
          <span className="text-sm text-muted-foreground tabular">
            Page {page} of {Math.ceil(n / PAGE)}
          </span>
          {page * PAGE < n ? (
            <Button asChild variant="outline" size="sm">
              <Link href={qs({ page: page + 1 })}>Next</Link>
            </Button>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}
