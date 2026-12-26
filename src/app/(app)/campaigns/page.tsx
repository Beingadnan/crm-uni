import Link from "next/link";
import { sql } from "drizzle-orm";
import { PageHeader } from "@/components/common/bits";
import { RangeBar } from "@/components/common/RangeBar";
import { SpendImport } from "@/components/common/SpendImport";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { LeadSource } from "@/db/schema";
import { SOURCE_LABEL } from "@/lib/intake";
import { can } from "@/lib/permissions";
import { funnelBy, pct, per, readRange, rupees, scopeSql } from "@/lib/server/analytics";
import { requirePerm } from "@/lib/server/session";

export const metadata = { title: "Campaigns" };

const LEVELS = {
  source: { label: "Source", lead: sql`l.source::text`, spend: sql`source::text` },
  campaign: { label: "Campaign", lead: sql`l.source::text || ' / ' || coalesce(l.campaign, '(no campaign)')`, spend: sql`source::text || ' / ' || coalesce(nullif(campaign, ''), '(no campaign)')` },
  adset: {
    label: "Ad set",
    lead: sql`coalesce(l.campaign, '(no campaign)') || ' / ' || coalesce(l.ad_set, '(no ad set)')`,
    spend: sql`coalesce(nullif(campaign, ''), '(no campaign)') || ' / ' || coalesce(nullif(ad_set, ''), '(no ad set)')`,
  },
  ad: {
    label: "Ad",
    lead: sql`coalesce(l.campaign, '(no campaign)') || ' / ' || coalesce(l.ad_name, '(no ad)')`,
    spend: sql`coalesce(nullif(campaign, ''), '(no campaign)') || ' / ' || coalesce(nullif(ad_name, ''), '(no ad)')`,
  },
  course: { label: "Course", lead: sql`coalesce(nullif(l.course, ''), 'Not given')`, spend: null },
  city: { label: "City", lead: sql`coalesce(nullif(l.city, ''), 'Not given')`, spend: null },
  state: { label: "State", lead: sql`coalesce(nullif(l.state, ''), 'Not given')`, spend: null },
  intake: { label: "Admission session", lead: sql`coalesce(nullif(l.intake, ''), 'Not given')`, spend: null },
} as const;
type Level = keyof typeof LEVELS;

export default async function Campaigns({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string; by?: string }> }) {
  const { me, db } = await requirePerm("campaigns.view", "leads.view_source");
  const sp = await searchParams;
  const r = readRange(sp);
  const by: Level = sp.by && sp.by in LEVELS ? (sp.by as Level) : "campaign";
  const L = LEVELS[by];
  const scope = await scopeSql(db, me);
  const rows = await funnelBy(db, L.lead, r.from, r.to, scope);
  const spendRows = L.spend
    ? ((
        (await db.execute(sql`
          select ${L.spend} as key, sum(amount_paise)::bigint as paise from ad_spend
          where day >= (${r.from}::timestamptz at time zone 'Asia/Kolkata')::date and day < (${r.to}::timestamptz at time zone 'Asia/Kolkata')::date
          group by 1`)) as unknown as { rows: { key: string; paise: string }[] }
      ).rows)
    : [];
  const spend = new Map(spendRows.map((s) => [s.key, Number(s.paise)]));
  for (const k of spend.keys()) if (!rows.some((x) => x.key === k)) rows.push({ key: k, leads: 0, enquiries: 0, valid: 0, contacted: 0, qualified: 0, applied: 0, admitted: 0, enrolled: 0, junk: 0 });
  const label = (k: string) => (by === "source" ? SOURCE_LABEL[k as LeadSource] ?? k : k.replace(/^(\w+) \//, (_, s: string) => `${SOURCE_LABEL[s as LeadSource] ?? s} /`));
  const tot = rows.reduce(
    (a, x) => ({ leads: a.leads + x.leads, qualified: a.qualified + x.qualified, applied: a.applied + x.applied, admitted: a.admitted + x.admitted, paise: a.paise + (spend.get(x.key) ?? 0) }),
    { leads: 0, qualified: 0, applied: 0, admitted: 0, paise: 0 },
  );
  const showSpend = !!L.spend;

  return (
    <>
      <PageHeader title="Campaigns" description="Which sources, campaigns and ads bring students who apply and get admitted.">
        <RangeBar path="/campaigns" current={r.key} keep={{ by }} />
      </PageHeader>
      <nav className="flex flex-wrap gap-2" aria-label="Break down by">
        {(Object.keys(LEVELS) as Level[]).map((k) => (
          <Button key={k} asChild size="sm" variant={by === k ? "default" : "outline"}>
            <Link href={`/campaigns?${new URLSearchParams({ by: k, ...(sp.range ? { range: sp.range } : {}), ...(sp.from ? { from: sp.from, to: sp.to ?? "" } : {}) })}`}>{LEVELS[k].label}</Link>
          </Button>
        ))}
      </nav>
      {showSpend ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {[
            ["Spend", tot.paise ? rupees(tot.paise) : "–"],
            ["Cost per lead", per(tot.paise, tot.leads)],
            ["Cost per qualified lead", per(tot.paise, tot.qualified)],
            ["Cost per application", per(tot.paise, tot.applied)],
            ["Cost per admission", per(tot.paise, tot.admitted)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl border bg-card p-4">
              <p className="font-display text-xl font-bold tabular">{v}</p>
              <p className="text-sm text-muted-foreground">{k}</p>
            </div>
          ))}
        </div>
      ) : null}
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{L.label}</TableHead>
              <TableHead className="text-right">Leads</TableHead>
              <TableHead className="text-right">Repeat enquiries</TableHead>
              <TableHead className="text-right">Valid</TableHead>
              <TableHead className="text-right">Contacted</TableHead>
              <TableHead className="text-right">Interested</TableHead>
              <TableHead className="text-right">Applications</TableHead>
              <TableHead className="text-right">Admissions</TableHead>
              <TableHead className="text-right">Enrolled</TableHead>
              {showSpend ? (
                <>
                  <TableHead className="text-right">Spend</TableHead>
                  <TableHead className="text-right">Per lead</TableHead>
                  <TableHead className="text-right">Per admission</TableHead>
                </>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((x) => {
              const sp = spend.get(x.key) ?? 0;
              return (
                <TableRow key={x.key}>
                  <TableCell className="max-w-80 truncate" title={label(x.key)}>
                    {label(x.key)}
                  </TableCell>
                  <TableCell className="text-right tabular">{x.leads}</TableCell>
                  <TableCell className="text-right tabular">{x.enquiries - x.leads}</TableCell>
                  <TableCell className="text-right tabular">{pct(x.valid, x.leads)}</TableCell>
                  <TableCell className="text-right tabular">{pct(x.contacted, x.leads)}</TableCell>
                  <TableCell className="text-right tabular">{x.qualified}</TableCell>
                  <TableCell className="text-right tabular">{x.applied}</TableCell>
                  <TableCell className="text-right tabular font-medium">{x.admitted}</TableCell>
                  <TableCell className="text-right tabular">{x.enrolled}</TableCell>
                  {showSpend ? (
                    <>
                      <TableCell className="text-right tabular">{sp ? rupees(sp) : "–"}</TableCell>
                      <TableCell className="text-right tabular">{sp ? per(sp, x.leads) : "–"}</TableCell>
                      <TableCell className="text-right tabular">{sp ? per(sp, x.admitted) : "–"}</TableCell>
                    </>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {rows.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">No leads in this period.</p> : null}
      </div>
      {can(me, "leads.import") || can(me, "settings.manage") ? (
        <Card>
          <CardHeader>
            <CardTitle className="font-display">Import ad spend</CardTitle>
          </CardHeader>
          <CardContent>
            <SpendImport />
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
