import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq, sql } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { AutoRefresh } from "@/components/outreach/AutoRefresh";
import { ChannelIcon, StatusTag, TestModeNote } from "@/components/outreach/bits";
import { CampaignControls } from "@/components/outreach/Controls";
import { MessagePreview } from "@/components/outreach/Preview";
import { campaignMessages, campaigns, leads, messageStatusEnum, statuses, teamMembers } from "@/db/schema";
import { AUDIENCE_VIEWS, campaignStats, canSendCampaigns } from "@/lib/outreach";
import { CHANNELS, SAMPLE_VARS } from "@/lib/outreachText";
import { requireMember } from "@/lib/server/session";
import { imageSrc } from "@/lib/outreachImage";
import { cn } from "@/lib/utils";

export const metadata = { title: "Campaign" };
export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const n = (v: number) => v.toLocaleString("en-IN");
const MSG_LABEL: Record<string, string> = {
  queued: "Waiting",
  sent: "Sent",
  delivered: "Delivered",
  opened: "Opened",
  clicked: "Clicked",
  replied: "Replied",
  failed: "Failed",
  skipped: "Left out",
};
const PAGE = 100;

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ show?: string; page?: string }> }) {
  const { me, db } = await requireMember();
  if (!canSendCampaigns(me)) redirect("/");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sp = await searchParams;
  const [row] = await db.select({ c: campaigns, by: teamMembers.name }).from(campaigns).leftJoin(teamMembers, eq(teamMembers.id, campaigns.createdById)).where(eq(campaigns.id, id));
  if (!row) notFound();
  const { c, by } = row;
  const s = (await campaignStats(db, [c.id])).get(c.id) ?? { queued: 0, sent: 0, delivered: 0, opened: 0, clicked: 0, replied: 0, failed: 0, skipped: 0 };
  const show = sp.show && (messageStatusEnum.enumValues as readonly string[]).includes(sp.show) ? (sp.show as (typeof messageStatusEnum.enumValues)[number]) : null;
  const page = Math.max(1, Math.min(500, Number(sp.page) || 1));
  const list = await db
    .select({ m: campaignMessages, name: leads.name, ref: leads.ref, stage: statuses.label })
    .from(campaignMessages)
    .leftJoin(leads, eq(leads.id, campaignMessages.leadId))
    .leftJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(and(eq(campaignMessages.campaignId, c.id), show ? eq(campaignMessages.status, show) : undefined))
    .orderBy(sql`case ${campaignMessages.status} when 'failed' then 0 when 'queued' then 1 when 'skipped' then 3 else 2 end`, asc(leads.name))
    .limit(PAGE + 1)
    .offset((page - 1) * PAGE);
  const more = list.length > PAGE;
  const pct = c.total ? Math.round((s.sent / c.total) * 100) : 0;
  const email = c.channel === "email";
  const f = c.filters;
  const audience = f.leadIds?.length
    ? `${n(f.leadIds.length)} students picked by hand`
    : [AUDIENCE_VIEWS[(f.view as keyof typeof AUDIENCE_VIEWS) ?? "everything"] ?? "Every student", f.stage && `stage ${f.stage}`, f.course && `course has "${f.course}"`, f.from && `from ${f.from}`, f.to && `until ${f.to}`, f.owner && "one counsellor's students", f.source && `source ${f.source}`]
        .filter(Boolean)
        .join(", ");
  const tiles: { label: string; value: number; show?: string; tone?: string }[] = [
    { label: "Students", value: c.total },
    { label: "Sent", value: s.sent, show: "sent" },
    { label: "Waiting", value: s.queued, show: "queued" },
    { label: email ? "Opened" : "Delivered", value: email ? s.opened : s.delivered },
    { label: email ? "Clicked" : "Replied", value: email ? s.clicked : s.replied },
    { label: "Failed", value: s.failed, show: "failed", tone: s.failed ? "text-destructive" : undefined },
    { label: "Left out", value: s.skipped, show: "skipped" },
  ];
  const qs = (o: Record<string, string | number | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v) p.set(k, String(v));
    const str = p.toString();
    return str ? `?${str}` : "";
  };

  return (
    <div className="flex flex-col gap-5">
      {c.status === "sending" ? <AutoRefresh /> : null}
      <Link href="/outreach" className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All campaigns
      </Link>
      <PageHeader
        title={c.name}
        eyebrow={`${CHANNELS[c.channel].label} campaign${by ? ` by ${by}` : ""}`}
        description={
          c.status === "scheduled" && c.scheduledAt
            ? `Scheduled for ${dateFmt.format(c.scheduledAt)}. The audience is counted again when it starts.`
            : c.startedAt
              ? `Started ${dateFmt.format(c.startedAt)}${c.finishedAt ? `, ended ${dateFmt.format(c.finishedAt)}` : ""}.`
              : undefined
        }
      >
        <CampaignControls id={c.id} status={c.status} name={c.name} />
      </PageHeader>
      {c.testMode ? <TestModeNote /> : null}

      <section className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <ChannelIcon channel={c.channel} />
          <StatusTag status={c.status} />
          <span className="text-sm text-muted-foreground">To: {audience}</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Sent so far">
          <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-xs text-muted-foreground">
          {n(s.sent)} of {n(c.total)} sent ({pct}%)
          {c.status === "sending" && CHANNELS[c.channel].quietHours ? ". Pauses between 9 pm and 9 am India time." : ""}
        </p>
      </section>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        {tiles.map((t) => {
          const body = (
            <div className={cn("h-full rounded-2xl border bg-card p-3.5", t.show && show === t.show && "border-primary ring-1 ring-primary")}>
              <p className="text-xs text-muted-foreground">{t.label}</p>
              <p className={cn("mt-1 font-display text-xl font-bold tabular", t.tone)}>{n(t.value)}</p>
            </div>
          );
          return t.show ? (
            <Link key={t.label} href={qs({ show: show === t.show ? null : t.show })} className="rounded-2xl hover:[&>div]:bg-accent/50 focus-visible:outline-2">
              {body}
            </Link>
          ) : (
            <div key={t.label}>{body}</div>
          );
        })}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <section className="min-w-0 overflow-x-auto rounded-2xl border bg-card">
          <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
            <h2 className="text-sm font-semibold">{show ? `${MSG_LABEL[show]} (${n(tiles.find((t) => t.show === show)?.value ?? 0)})` : "Every student"}</h2>
            {show ? (
              <Link href={qs({})} className="text-xs text-primary hover:underline">
                Show all
              </Link>
            ) : null}
          </div>
          {list.length ? (
            <table className="w-full min-w-[520px] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="px-4 py-2 font-medium">Student</th>
                  <th className="px-3 py-2 font-medium">{email ? "Email" : "Mobile"}</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Note</th>
                </tr>
              </thead>
              <tbody>
                {list.slice(0, PAGE).map(({ m, name, ref, stage }) => (
                  <tr key={m.id} className="border-b last:border-0">
                    <td className="px-4 py-2.5">
                      {m.leadId && name ? (
                        <Link href={`/leads/${m.leadId}`} className="font-medium hover:underline">
                          {name}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">Deleted student</span>
                      )}
                      <span className="block text-xs text-muted-foreground">
                        {ref ? `#${ref}` : ""}
                        {stage ? `, ${stage}` : ""}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{email ? m.address || "None" : m.address ? `${m.address.slice(0, 2)}••••${m.address.slice(-4)}` : "None"}</td>
                    <td className="px-3 py-2.5">
                      <span className={cn("text-xs font-medium", m.status === "failed" && "text-destructive", m.status === "skipped" && "text-muted-foreground")}>{MSG_LABEL[m.status]}</span>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">{m.reason ?? (m.sentAt ? dateFmt.format(m.sentAt) : "")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">{c.status === "scheduled" ? "The list is made when the campaign starts." : "Nobody here."}</p>
          )}
          {page > 1 || more ? (
            <div className="flex justify-between border-t px-4 py-2 text-sm">
              {page > 1 ? <Link href={qs({ show, page: page - 1 })} className="text-primary hover:underline">Previous</Link> : <span />}
              {more ? <Link href={qs({ show, page: page + 1 })} className="text-primary hover:underline">Next</Link> : null}
            </div>
          ) : null}
        </section>
        <aside className="flex min-w-0 flex-col gap-2">
          <h2 className="text-sm font-semibold">The message</h2>
          <p className="text-xs text-muted-foreground">As sent, shown with a sample student.</p>
          <MessagePreview channel={c.channel} subject={c.subject} body={c.body} vars={SAMPLE_VARS} image={imageSrc(c.imagePath)} />
        </aside>
      </div>
    </div>
  );
}
