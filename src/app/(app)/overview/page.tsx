import { can } from "@/lib/permissions";
import Link from "next/link";
import { and, eq, sql } from "drizzle-orm";
import {
  AlarmClock,
  ArrowRight,
  FileCheck2,
  GraduationCap,
  Inbox,
  PhoneCall,
  TriangleAlert,
  UserX,
  Wallet,
} from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { RangeBar } from "@/components/common/RangeBar";
import {
  Delta,
  Kpi,
  PersonAvatar,
  SectionTitle,
  sourceColor,
} from "@/components/common/visual";
import { AreaCompare, Donut } from "@/components/charts/Charts";
import { leads, statuses, type LeadSource } from "@/db/schema";
import { SOURCE_LABEL } from "@/lib/sources";
import {
  funnelBy,
  pct,
  per,
  readRange,
  rupees,
  scopeSql,
  type Funnel,
} from "@/lib/server/analytics";
import { requirePerm } from "@/lib/server/session";
import { seesSource } from "@/lib/sourceAccess";
import { worksLeads } from "@/lib/nav";
import { cn } from "@/lib/utils";

export const metadata = { title: "Overview" };

const rowsOf = <T,>(r: unknown) => (r as { rows: T[] }).rows;
const EMPTY: Funnel = {
  key: "",
  leads: 0,
  enquiries: 0,
  valid: 0,
  contacted: 0,
  qualified: 0,
  applied: 0,
  admitted: 0,
  enrolled: 0,
  junk: 0,
};
const dayFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
});

export default async function Overview({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  const { me, db } = await requirePerm("reports.view");
  const sp = await searchParams;
  const r = readRange(sp);
  const len = r.to.getTime() - r.from.getTime();
  const prevFrom = new Date(r.from.getTime() - len);
  const scope = await scopeSql(db, me);
  const sc = scope ? sql`and ${scope}` : sql``;

  const [
    [cur = EMPTY],
    [prev = EMPTY],
    bySource,
    [live],
    series,
    people,
    campaigns,
    spendRows,
  ] = await Promise.all([
    funnelBy(db, sql`'all'`, r.from, r.to, scope),
    funnelBy(db, sql`'all'`, prevFrom, r.from, scope),
    funnelBy(db, sql`l.source::text`, r.from, r.to, scope),
    db
      .execute(
        sql`select
          count(*) filter (where not s.is_closed and l.next_follow_up_at < now() - interval '15 minutes')::int as overdue,
          count(*) filter (where l.owner_id is null and not s.is_closed)::int as waiting,
          count(*) filter (where not s.is_closed and l.sla_alerted_at is not null and l.attempts = 0)::int as late,
          count(*) filter (where not s.is_closed and l.next_follow_up_at is not null)::int as pending,
          count(*) filter (where not s.is_closed and l.first_contacted_at is null)::int as uncontacted,
          count(*) filter (where not s.is_closed and l.status_key in ('interested', 'counselling_scheduled', 'counselling_completed'))::int as interested,
          count(*) filter (where not s.is_closed and s.is_applied and not s.is_admitted)::int as applying,
          count(*) filter (where not s.is_closed and exists (select 1 from lead_documents d where d.lead_id = l.id and d.status in ('pending', 'rejected')))::int as docs_pending,
          count(*) filter (where exists (select 1 from applications a where a.lead_id = l.id and a.status = 'accepted') and not s.is_admitted)::int as offers
        from leads l join statuses s on s.key = l.status_key where true ${sc}`,
      )
      .then(rowsOf<Record<string, number>>),
    db
      .execute(
        sql`with d as (select generate_series(0, greatest(0, ceil(extract(epoch from (${r.to}::timestamptz - ${r.from}::timestamptz)) / 86400)::int - 1)) as i)
        select d.i,
          (select count(*) from leads l where l.created_at >= ${r.from}::timestamptz + d.i * interval '1 day' and l.created_at < ${r.from}::timestamptz + (d.i + 1) * interval '1 day' ${sc})::int as n,
          (select count(*) from leads l where l.created_at >= ${prevFrom}::timestamptz + d.i * interval '1 day' and l.created_at < ${prevFrom}::timestamptz + (d.i + 1) * interval '1 day' ${sc})::int as prev
        from d order by d.i`,
      )
      .then(rowsOf<{ i: number; n: number; prev: number }>),
    db
      .execute(
        sql`select m.name, count(l.*)::int as leads,
          count(l.*) filter (where s.is_contacted)::int as contacted,
          count(l.*) filter (where s.is_applied)::int as applied,
          count(l.*) filter (where s.is_admitted)::int as admitted,
          (select count(*) from activities a where a.actor_id = m.id and a.type = 'call' and a.created_at >= ${r.from} and a.created_at < ${r.to})::int as calls
        from team_members m
        left join leads l on l.owner_id = m.id and l.created_at >= ${r.from} and l.created_at < ${r.to} ${sc}
        left join statuses s on s.key = l.status_key
        where m.active and m.receives_leads
        group by m.id, m.name order by admitted desc, leads desc limit 10`,
      )
      .then(
        rowsOf<{
          name: string;
          leads: number;
          contacted: number;
          applied: number;
          admitted: number;
          calls: number;
        }>,
      ),
    funnelBy(db, sql`coalesce(l.campaign, '')`, r.from, r.to, scope),
    db
      .execute(
        sql`select coalesce(sum(amount_paise) filter (where day >= (${r.from}::timestamptz at time zone 'Asia/Kolkata')::date and day < (${r.to}::timestamptz at time zone 'Asia/Kolkata')::date), 0)::bigint as cur,
          coalesce(sum(amount_paise) filter (where day >= (${prevFrom}::timestamptz at time zone 'Asia/Kolkata')::date and day < (${r.from}::timestamptz at time zone 'Asia/Kolkata')::date), 0)::bigint as prev
        from ad_spend`,
      )
      .then(rowsOf<{ cur: string; prev: string }>),
  ]);
  const spend = Number(spendRows[0]?.cur ?? 0);
  const spendPrev = Number(spendRows[0]?.prev ?? 0);
  const chart = series.map((d) => ({
    day: dayFmt.format(new Date(r.from.getTime() + d.i * 86_400_000)),
    n: d.n,
    prev: d.prev,
  }));
  const funnel = [
    ["Enquiries", cur.leads, "/leads"],
    ["Contacted", cur.contacted, "/leads?view=open"],
    ["Qualified", cur.qualified, "/leads?heat=hot"],
    ["Applied", cur.applied, "/leads?view=applying"],
    ["Admitted", cur.admitted, "/admissions"],
    ["Enrolled", cur.enrolled, "/admissions?state=enrolled"],
  ] as const;
  const topCamps = campaigns.filter((c) => c.key).slice(0, 6);
  const leadMax = Math.max(1, ...people.map((p) => p.leads));
  // Source, campaigns and ad spend are for the owner only.
  const src = seesSource(me);
  // Owners don't counsel: students still in their own name should go to an employee.
  const [{ mine }] = worksLeads(me)
    ? [{ mine: 0 }]
    : await db
        .select({ mine: sql<number>`count(*)::int` })
        .from(leads)
        .innerJoin(statuses, eq(statuses.key, leads.statusKey))
        .where(and(eq(leads.ownerId, me.id), eq(statuses.isClosed, false)));
  // People and owner actions: live, not tied to the date range.
  const [team] = await db
    .execute(
      sql`select
        (select count(*) from team_members m where m.active and m.deleted_at is null and m.receives_leads and m.role <> 'partner')::int as staff,
        (select count(distinct a.actor_id) from activities a join team_members m on m.id = a.actor_id where m.active and a.created_at > now() - interval '45 minutes')::int as working,
        (select count(*) from team_members m where m.active and m.deleted_at is null and m.availability <> 'available')::int as away,
        (select count(*) from help_requests h where h.status <> 'resolved')::int as help,
        (select count(*) from help_requests h where h.status <> 'resolved' and h.urgent)::int as urgent_help,
        (select count(*) from partner_payouts p where p.status = 'pending')::int as to_approve,
        (select coalesce(sum(p.amount_paise), 0) from partner_payouts p where p.status = 'approved')::bigint as approved_unpaid,
        (select extract(epoch from now() - min(l.created_at))::int from leads l join statuses s on s.key = l.status_key where l.owner_id is null and not s.is_closed ${sc}) as oldest_wait`,
    )
    .then(
      rowsOf<{
        staff: number;
        working: number;
        away: number;
        help: number;
        urgent_help: number;
        to_approve: number;
        approved_unpaid: string;
        oldest_wait: number | null;
      }>,
    );
  const waitText =
    team.oldest_wait == null
      ? ""
      : team.oldest_wait < 3600
        ? `${Math.max(1, Math.round(team.oldest_wait / 60))} min`
        : team.oldest_wait < 172_800
          ? `${Math.round(team.oldest_wait / 3600)} h`
          : `${Math.round(team.oldest_wait / 86_400)} days`;
  const alerts = [
    {
      n: mine,
      label: `student${mine === 1 ? "" : "s"} in your name; assign to an employee`,
      href: `/leads?owner=${me.id}&view=open`,
      icon: UserX,
    },
    {
      n: live.overdue,
      label: "follow-ups overdue",
      href: "/leads?view=overdue",
      icon: AlarmClock,
    },
    {
      n: live.waiting,
      label: `leads waiting for a counsellor${waitText ? `, oldest ${waitText}` : ""}`,
      href: "/leads?view=unassigned",
      icon: UserX,
    },
    {
      n:
        can(me, "leads.assign") || can(me, "team.manage")
          ? team.urgent_help
          : 0,
      label: "urgent help requests",
      href: "/help",
      icon: TriangleAlert,
    },
    {
      n: can(me, "partners.view") ? team.to_approve : 0,
      label: "commissions waiting for approval",
      href: "/partners",
      icon: Wallet,
    },
    {
      n: live.late,
      label: "first calls late",
      href: "/leads?view=late",
      icon: TriangleAlert,
    },
  ].filter((a) => a.n > 0);

  return (
    <>
      <PageHeader
        title="Overview"
        description={`${r.label}, compared with the ${r.label.toLowerCase().startsWith("today") ? "day" : "period"} before`}
      >
        <RangeBar path="/overview" current={r.key} />
      </PageHeader>

      {alerts.length ? (
        <div className="flex flex-wrap gap-2" role="status">
          {alerts.map((a) => (
            <Link
              key={a.href}
              href={a.href}
              className="inline-flex items-center gap-2 rounded-full border border-destructive/25 bg-danger-soft px-3 py-1.5 text-sm text-destructive hover:border-destructive/50"
            >
              <a.icon className="size-4" aria-hidden />
              <b className="tabular">{a.n}</b> {a.label}
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          ))}
        </div>
      ) : null}

      <nav aria-label="Quick actions" className="flex flex-wrap gap-2">
        {(
          [
            ["/leads/new", "Add a student", can(me, "leads.edit")],
            ["/leads?view=unassigned", "Assign leads", can(me, "leads.assign")],
            ["/tasks", "Create a task", can(me, "leads.assign")],
            [
              "/announcements",
              "Send an announcement",
              can(me, "settings.manage") || can(me, "team.manage"),
            ],
            [
              "/help",
              "Help requests",
              can(me, "leads.assign") || can(me, "team.manage"),
            ],
            [
              "/team-today",
              "Team today",
              can(me, "leads.assign") || can(me, "team.manage"),
            ],
            ["/import", "Import leads", can(me, "leads.import")],
            ["/leads?view=overdue", "Overdue follow-ups", true],
            ["/employees", "Add an employee", can(me, "team.manage")],
            ["/teams", "Create a team", can(me, "team.manage")],
            ["/partners", "Add a partner", can(me, "partners.manage")],
            ["/reports", "Open reports", can(me, "reports.view")],
          ] as const
        )
          .filter(([, , show]) => show)
          .map(([href, label]) => (
            <Link
              key={href}
              href={href}
              className="rounded-full border bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent"
            >
              {label}
            </Link>
          ))}
      </nav>

      {can(me, "leads.assign") || can(me, "team.manage") ? (
        <section
          aria-label="Your team now"
          className="grid grid-cols-2 gap-3 lg:grid-cols-4"
        >
          <Kpi
            label="Counsellors"
            value={team.staff}
            icon={UserX}
            hint={<span>{team.away} on break or in a meeting</span>}
            href="/employees"
          />
          <Kpi
            label="Working now"
            value={team.working}
            icon={PhoneCall}
            hint={<span>logged work in the last 45 min</span>}
            href="/team-today"
          />
          <Kpi
            label="Open help requests"
            value={team.help}
            icon={TriangleAlert}
            tone={team.urgent_help ? "alert" : undefined}
            hint={<span>{team.urgent_help} urgent</span>}
            href="/help"
          />
          {can(me, "partners.view") ? (
            <Kpi
              label="Commission to approve"
              value={team.to_approve}
              icon={Wallet}
              hint={
                <span>
                  {rupees(Number(team.approved_unpaid))} approved, not paid
                </span>
              }
              href="/partners"
            />
          ) : null}
        </section>
      ) : null}

      <section aria-label="Students right now" className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">Students right now</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <Kpi label="Not contacted yet" value={live.uncontacted} icon={PhoneCall} tone={live.uncontacted ? "alert" : undefined} href="/leads?view=uncontacted" />
          <Kpi label="Interested" value={live.interested} icon={GraduationCap} href="/leads?view=interested" hint={<span>interested or in counselling</span>} />
          <Kpi label="Applications in progress" value={live.applying} icon={FileCheck2} href="/applications" />
          <Kpi label="Documents pending" value={live.docs_pending} icon={Inbox} href="/applications" hint={<span>students with a file still to come or redo</span>} />
          <Kpi label="Offers received" value={live.offers} icon={Wallet} href="/applications?view=accepted" hint={<span>not admitted yet</span>} />
        </div>
      </section>

      <section
        aria-label="Key numbers"
        className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6"
      >
        <Kpi
          label="Enquiries"
          value={cur.leads}
          icon={Inbox}
          href="/leads"
          spark={series.map((d) => d.n)}
          delta={<Delta now={cur.leads} before={prev.leads} />}
        />
        <Kpi
          label="Contacted"
          value={pct(cur.contacted, cur.leads)}
          icon={PhoneCall}
          delta={<Delta now={cur.contacted} before={prev.contacted} />}
          hint={<span>{cur.contacted} students</span>}
        />
        <Kpi
          label="Applications"
          value={cur.applied}
          icon={FileCheck2}
          href="/applications"
          delta={<Delta now={cur.applied} before={prev.applied} />}
        />
        <Kpi
          label="Admissions"
          value={cur.admitted}
          icon={GraduationCap}
          tone="brand"
          delta={<Delta now={cur.admitted} before={prev.admitted} />}
          hint={<span>{pct(cur.admitted, cur.leads)} of enquiries</span>}
        />
        <Kpi
          label="Pending follow-ups"
          value={live.pending}
          icon={AlarmClock}
          hint={<span>{live.overdue} overdue now</span>}
          href="/follow-ups?who=team"
        />
        {src ? (
          <Kpi
            label="Cost per admission"
            value={spend && cur.admitted ? per(spend, cur.admitted) : "N/A"}
            icon={Wallet}
            hint={
              spend ? (
                <span>
                  {rupees(spend)} spent, {cur.leads ? per(spend, cur.leads) : "N/A"} per enquiry,{" "}
                  {cur.applied ? per(spend, cur.applied) : "N/A"} per application
                </span>
              ) : (
                <Link href="/campaigns" className="underline">
                  Import ad spend
                </Link>
              )
            }
            delta={
              spend ? (
                <Delta
                  now={spend}
                  before={spendPrev}
                  goodWhenUp={false}
                  suffix="spend vs last period"
                />
              ) : undefined
            }
          />
        ) : null}
      </section>

      <div
        className={
          src
            ? "grid gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]"
            : "grid gap-6"
        }
      >
        <section className="rounded-xl border bg-card p-5 shadow-card">
          <SectionTitle title="Enquiries">
            <span className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-4 rounded bg-chart-1" /> {r.label}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0 w-4 border-t-2 border-dashed border-muted-foreground" />{" "}
                Before
              </span>
            </span>
          </SectionTitle>
          <div className="mt-4">
            <AreaCompare data={chart} />
          </div>
        </section>

        {src ? (
          <section className="rounded-xl border bg-card p-5 shadow-card">
            <SectionTitle title="By source" />
            <div className="mt-4 flex flex-wrap items-center gap-6">
              <Donut
                total={cur.leads}
                label="enquiries"
                data={bySource.map((s) => ({
                  name: SOURCE_LABEL[s.key as LeadSource] ?? s.key,
                  n: s.leads,
                  color: sourceColor(s.key as LeadSource),
                }))}
              />
              <ul className="flex min-w-40 flex-1 flex-col gap-2.5 text-sm">
                {bySource.map((s) => (
                  <li key={s.key} className="flex items-center gap-2">
                    <span
                      className="size-2.5 rounded-sm"
                      style={{ background: sourceColor(s.key as LeadSource) }}
                      aria-hidden
                    />
                    <span className="flex-1 truncate">
                      {SOURCE_LABEL[s.key as LeadSource] ?? s.key}
                    </span>
                    <span className="font-medium tabular">{s.leads}</span>
                    <span className="w-12 text-right text-xs text-muted-foreground tabular">
                      {pct(s.admitted, s.leads)}
                    </span>
                  </li>
                ))}
                {bySource.length ? (
                  <li className="text-right text-[11px] text-muted-foreground">
                    last column: admitted
                  </li>
                ) : (
                  <li className="text-muted-foreground">No enquiries yet.</li>
                )}
              </ul>
            </div>
          </section>
        ) : null}
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="rounded-xl border bg-card p-5 shadow-card">
          <SectionTitle title="Admission funnel" />
          <ol className="mt-4 flex flex-col gap-2.5">
            {funnel.map(([label, n, href], i) => {
              const prevN = i ? funnel[i - 1][1] : n;
              const w = cur.leads ? Math.max(2, (n / cur.leads) * 100) : 0;
              return (
                <li
                  key={label}
                  className="grid grid-cols-[6.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-sm"
                >
                  <Link
                    href={href}
                    className="text-muted-foreground hover:text-foreground hover:underline"
                  >
                    {label}
                  </Link>
                  <span className="h-7 overflow-hidden rounded-md bg-muted">
                    <span
                      className="flex h-full items-center rounded-md px-2 text-xs font-semibold text-white tabular"
                      style={{
                        width: `${w}%`,
                        background: `oklch(${0.5 + i * 0.045} 0.15 ${262 - i * 22})`,
                      }}
                    >
                      {n}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "text-right text-xs tabular",
                      i ? "text-muted-foreground" : "",
                    )}
                  >
                    {i ? `${pct(n, prevN)} step` : "100%"}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>

        <section className="rounded-xl border bg-card p-5 shadow-card">
          <SectionTitle title="Counsellor leaderboard">
            <Link href="/reports" className="text-xs text-info hover:underline">
              Full report
            </Link>
          </SectionTitle>
          <ol className="mt-4 flex flex-col gap-3">
            {people.map((p, i) => (
              <li
                key={p.name}
                className="grid grid-cols-[1.25rem_auto_minmax(0,1fr)_auto] items-center gap-3 text-sm"
              >
                <span
                  className={cn(
                    "text-xs font-semibold text-muted-foreground tabular",
                    i === 0 && p.admitted && "text-brand",
                  )}
                >
                  {i + 1}
                </span>
                <PersonAvatar name={p.name} size={30} />
                <div className="min-w-0">
                  <p className="truncate font-medium">{p.name}</p>
                  <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full bg-chart-1"
                      style={{ width: `${(p.leads / leadMax) * 100}%` }}
                    />
                  </span>
                </div>
                <div className="text-right text-xs text-muted-foreground tabular">
                  <p>
                    <b className="text-foreground">{p.admitted}</b> admitted
                  </p>
                  <p>
                    {p.leads} leads, {p.calls} calls
                  </p>
                </div>
              </li>
            ))}
            {people.length === 0 ? (
              <li className="text-sm text-muted-foreground">
                No counsellors yet.
              </li>
            ) : null}
          </ol>
        </section>
      </div>

      {src ? (
        <section className="overflow-hidden rounded-xl border bg-card shadow-card">
          <div className="flex items-center justify-between p-5 pb-3">
            <SectionTitle title="Top campaigns" />
            <Link
              href="/campaigns"
              className="text-xs text-info hover:underline"
            >
              All campaigns
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-5 py-2 text-left font-medium">Campaign</th>
                  <th className="px-3 py-2 text-right font-medium">
                    Enquiries
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    Contacted
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    Qualified
                  </th>
                  <th className="px-3 py-2 text-right font-medium">Applied</th>
                  <th className="px-5 py-2 text-right font-medium">Admitted</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {topCamps.map((c) => (
                  <tr key={c.key} className="hover:bg-accent/40">
                    <td className="max-w-72 truncate px-5 py-2.5 font-medium">
                      <Link
                        href={`/leads?campaign=${encodeURIComponent(c.key)}`}
                        className="hover:underline"
                      >
                        {c.key}
                      </Link>
                    </td>
                    <td className="px-3 text-right tabular">{c.leads}</td>
                    <td className="px-3 text-right tabular">
                      {pct(c.contacted, c.leads)}
                    </td>
                    <td className="px-3 text-right tabular">
                      {pct(c.qualified, c.leads)}
                    </td>
                    <td className="px-3 text-right tabular">{c.applied}</td>
                    <td className="px-5 text-right font-semibold tabular">
                      {c.admitted}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {topCamps.length === 0 ? (
              <p className="px-5 pb-5 text-sm text-muted-foreground">
                No campaign enquiries in this period.
              </p>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  );
}
