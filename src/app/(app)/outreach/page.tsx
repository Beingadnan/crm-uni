import Link from "next/link";
import { redirect } from "next/navigation";
import { desc, eq, sql } from "drizzle-orm";
import { Megaphone, Plus } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/common/bits";
import { ChannelIcon, OutreachTabs, StatusTag, TestModeNote } from "@/components/outreach/bits";
import { Button } from "@/components/ui/button";
import { campaigns, messageTemplates, teamMembers } from "@/db/schema";
import { campaignStats, canSendCampaigns } from "@/lib/outreach";
import { CHANNELS } from "@/lib/outreachText";
import { requireMember } from "@/lib/server/session";

export const metadata = { title: "Outreach" };
export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const n = (v: number) => v.toLocaleString("en-IN");

export default async function OutreachPage() {
  const { me, db } = await requireMember();
  if (!canSendCampaigns(me)) redirect("/");
  const rows = await db
    .select({ c: campaigns, by: teamMembers.name })
    .from(campaigns)
    .leftJoin(teamMembers, eq(teamMembers.id, campaigns.createdById))
    .orderBy(desc(campaigns.createdAt))
    .limit(100);
  const stats = await campaignStats(db, rows.map((r) => r.c.id));
  const [tpl] = await db
    .select({ approved: sql<number>`count(*) filter (where ${messageTemplates.status} = 'approved')::int`, drafts: sql<number>`count(*) filter (where ${messageTemplates.status} = 'draft')::int` })
    .from(messageTemplates);
  const total = { campaigns: rows.length, sent: 0, failed: 0, skipped: 0 };
  for (const s of stats.values()) {
    total.sent += s.sent;
    total.failed += s.failed;
    total.skipped += s.skipped;
  }
  const anyTest = rows.some((r) => r.c.testMode);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Outreach" description="Send one message to many students by email, WhatsApp, SMS or voice, and see how it went.">
        <Button asChild variant="secondary">
          <Link href="/outreach/new">
            <Plus className="size-4" aria-hidden /> New campaign
          </Link>
        </Button>
      </PageHeader>
      <OutreachTabs active="/outreach" />
      {anyTest || !rows.length ? <TestModeNote /> : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Campaigns" value={n(total.campaigns)} />
        <Tile label="Messages sent" value={n(total.sent)} />
        <Tile label="Left out" value={n(total.skipped)} hint="No address, junk or opted out" />
        <Tile label="Approved templates" value={n(tpl?.approved ?? 0)} hint={tpl?.drafts ? `${tpl.drafts} waiting for approval` : undefined} href="/outreach/templates" />
      </div>

      {rows.length ? (
        <div className="overflow-x-auto rounded-2xl border bg-card">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">Campaign</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 text-right font-medium">Students</th>
                <th className="px-3 py-2.5 text-right font-medium">Sent</th>
                <th className="px-3 py-2.5 text-right font-medium">Failed</th>
                <th className="px-4 py-2.5 font-medium">When</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ c, by }) => {
                const s = stats.get(c.id);
                const pct = c.total ? Math.round(((s?.sent ?? 0) / c.total) * 100) : 0;
                return (
                  <tr key={c.id} className="border-b last:border-0 hover:bg-accent/40">
                    <td className="px-4 py-3">
                      <Link href={`/outreach/${c.id}`} className="flex items-center gap-3 focus-visible:outline-2">
                        <ChannelIcon channel={c.channel} />
                        <span className="min-w-0">
                          <span className="block font-medium">{c.name}</span>
                          <span className="block text-xs text-muted-foreground">
                            {CHANNELS[c.channel].label}
                            {by ? `, by ${by}` : ""}
                            {c.testMode ? ", test mode" : ""}
                          </span>
                        </span>
                      </Link>
                    </td>
                    <td className="px-3 py-3">
                      <StatusTag status={c.status} />
                    </td>
                    <td className="px-3 py-3 text-right tabular">{n(c.total)}</td>
                    <td className="px-3 py-3 text-right tabular">
                      {n(s?.sent ?? 0)}
                      {c.total ? <span className="block text-xs text-muted-foreground">{pct}%</span> : null}
                    </td>
                    <td className="px-3 py-3 text-right tabular">{s?.failed ? <span className="text-destructive">{n(s.failed)}</span> : "0"}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {c.status === "scheduled" && c.scheduledAt ? `Goes ${dateFmt.format(c.scheduledAt)}` : dateFmt.format(c.startedAt ?? c.createdAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="No campaigns yet" icon={Megaphone}>
          Write a template, get it approved, then send it to a group of students.{" "}
          <Link href="/outreach/templates/new" className="font-medium text-primary hover:underline">
            Write your first template
          </Link>
        </EmptyState>
      )}
    </div>
  );
}

function Tile({ label, value, hint, href }: { label: string; value: string; hint?: string; href?: string }) {
  const body = (
    <div className="h-full rounded-2xl border bg-card p-4 transition-colors">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 font-display text-2xl font-bold tabular">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
  return href ? (
    <Link href={href} className="rounded-2xl hover:[&>div]:bg-accent/50 focus-visible:outline-2">
      {body}
    </Link>
  ) : (
    body
  );
}
