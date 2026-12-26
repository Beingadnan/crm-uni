import { eq, sql } from "drizzle-orm";
import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { settings, type LeadSource } from "@/db/schema";
import { fmtAgo } from "@/lib/format";
import { SOURCE_LABEL } from "@/lib/intake";
import { requirePerm } from "@/lib/server/session";

export const metadata = { title: "Integrations" };

function Status({ ok, warn, children }: { ok: boolean; warn?: boolean; children: React.ReactNode }) {
  const Icon = ok ? CheckCircle2 : warn ? CircleDashed : XCircle;
  return (
    <p className="flex items-start gap-2 text-sm">
      <Icon className={`mt-0.5 size-4 shrink-0 ${ok ? "text-success" : warn ? "text-warning" : "text-destructive"}`} aria-hidden />
      <span>{children}</span>
    </p>
  );
}

export default async function Integrations() {
  const { db } = await requirePerm("settings.manage");
  const res = await db.execute(sql`
    select source::text as source, max(created_at) as last, count(*) filter (where created_at > now() - interval '7 days')::int as week
    from leads group by 1`);
  const bySource = new Map((res as unknown as { rows: { source: string; last: string; week: number }[] }).rows.map((r) => [r.source, r]));
  const [tick] = await db.select().from(settings).where(eq(settings.key, "lastTick"));
  const tickAt = tick ? new Date(String((tick.value as { at: string }).at)) : null;
  const fresh = !!tickAt && new Date().getTime() - tickAt.getTime() < 20 * 60_000;
  const app = process.env.NEXT_PUBLIC_APP_URL || "https://crm.successmentorix.com";
  const intakeSet = (process.env.CRM_INTAKE_SECRET ?? "").length >= 16;
  const cronSet = (process.env.CRM_CRON_SECRET ?? "").length >= 16;
  const src = (k: LeadSource) => {
    const r = bySource.get(k);
    return r ? `Last lead ${fmtAgo(new Date(r.last))}, ${r.week} in the last 7 days.` : "No leads received yet.";
  };
  return (
    <>
      <PageHeader title="Integrations" description="Where leads come in from, and whether each connection is working." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="font-display">Lead intake address</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <code className="rounded bg-muted px-2 py-1 text-sm break-all">{app}/api/intake</code>
            <Status ok={intakeSet}>{intakeSet ? "Secret is set. Senders must include it." : "CRM_INTAKE_SECRET is not set: intake is closed."}</Status>
            <p className="text-sm text-muted-foreground">
              The website and the Apps Script post here with the shared secret. A retried delivery with the same lead ID is ignored.
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="font-display">Automatic checks (every 5 minutes)</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Status ok={!!tickAt && fresh} warn={!tickAt}>
              {tickAt ? `Last run ${fmtAgo(tickAt)}.` : "Not run yet."} Flags late first calls, reassigns if set, and gives out waiting leads.
            </Status>
            <Status ok={cronSet}>{cronSet ? "Secret is set." : "CRM_CRON_SECRET is not set."}</Status>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="font-display">Meta Lead Ads</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Status ok={bySource.has("meta")} warn>
              {src("meta")}
            </Status>
            <p className="text-sm text-muted-foreground">
              Comes through the existing Apps Script sync, which forwards each new form lead here. Campaign, ad set, ad and form are kept on the
              lead.
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="font-display">Website and Google Ads</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Status ok={bySource.has("website") || bySource.has("google_ads")} warn>
              {SOURCE_LABEL.website}: {src("website")}
            </Status>
            <Status ok={bySource.has("google_ads")} warn>
              {SOURCE_LABEL.google_ads}: {src("google_ads")}
            </Status>
            <p className="text-sm text-muted-foreground">
              successmentorix.com forms post here. A visit from a Google Ads click (gclid or paid UTM) is recorded as Google Ads; everything else
              as free website traffic. UTM parameters are kept.
            </p>
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="font-display">Next to connect</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <p className="font-medium">WhatsApp Business Platform</p>
              <p className="text-muted-foreground">
                Needs a Meta Business account, a WhatsApp number and approved templates. Until then, counsellors send from their own WhatsApp
                with the ready messages, and each one is logged on the student.
              </p>
            </div>
            <div>
              <p className="font-medium">Telephony (click-to-call, recordings)</p>
              <p className="text-muted-foreground">
                Needs a provider (for example Exotel or Knowlarity). Until then, Call opens the phone dialer and counsellors log the outcome.
              </p>
            </div>
            <div>
              <p className="font-medium">Email and SMS</p>
              <p className="text-muted-foreground">Needs a sender (for example Resend for email, MSG91 for DLT-registered SMS).</p>
            </div>
            <div>
              <p className="font-medium">Ad spend</p>
              <p className="text-muted-foreground">Import daily spend from Meta and Google Ads on the Campaigns page to see cost per admission.</p>
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
