import Link from "next/link";
import { redirect } from "next/navigation";
import { asc, ne } from "drizzle-orm";
import { FileText, Plus } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/common/bits";
import { ChannelIcon, OutreachTabs, StatusTag } from "@/components/outreach/bits";
import { Button } from "@/components/ui/button";
import { messageTemplates } from "@/db/schema";
import { canSendCampaigns } from "@/lib/outreach";
import { CHANNELS, type ChannelKey } from "@/lib/outreachText";
import { requireMember } from "@/lib/server/session";
import { imageSrc } from "@/lib/outreachImage";

export const metadata = { title: "Templates" };
export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });

export default async function TemplatesPage() {
  const { me, db } = await requireMember();
  if (!canSendCampaigns(me)) redirect("/");
  const rows = await db.select().from(messageTemplates).where(ne(messageTemplates.status, "archived")).orderBy(asc(messageTemplates.name));
  const groups = (Object.keys(CHANNELS) as ChannelKey[]).map((c) => ({ c, items: rows.filter((r) => r.channel === c) })).filter((g) => g.items.length);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Templates" description="Write a message once and reuse it. Student details like the first name and course fill in on their own.">
        <Button asChild variant="secondary">
          <Link href="/outreach/templates/new">
            <Plus className="size-4" aria-hidden /> New template
          </Link>
        </Button>
      </PageHeader>
      <OutreachTabs active="/outreach/templates" />
      {groups.length ? (
        groups.map(({ c, items }) => (
          <section key={c} className="flex flex-col gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <ChannelIcon channel={c} className="size-6" /> {CHANNELS[c].label}
              <span className="font-normal text-muted-foreground">({items.length})</span>
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((t) => (
                <Link key={t.id} href={`/outreach/templates/${t.id}`} className="flex flex-col gap-2 rounded-2xl border bg-card p-4 transition-colors hover:bg-accent/40 focus-visible:outline-2">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium">{t.name}</span>
                    <StatusTag status={t.status} />
                  </div>
                  {t.imagePath ? (
                    // eslint-disable-next-line @next/next/no-img-element -- uploaded picture, sizes vary
                    <img src={imageSrc(t.imagePath) ?? ""} alt="" className="h-24 w-full rounded-lg object-cover" loading="lazy" />
                  ) : null}
                  {t.subject ? <p className="truncate text-sm font-medium text-muted-foreground">{t.subject}</p> : null}
                  <p className="line-clamp-3 text-sm whitespace-pre-line text-muted-foreground">{t.body}</p>
                  <p className="mt-auto text-xs text-muted-foreground">
                    {t.status === "draft" ? "Waiting for approval" : `Approved ${t.approvedAt ? dateFmt.format(t.approvedAt) : ""}`}
                  </p>
                </Link>
              ))}
            </div>
          </section>
        ))
      ) : (
        <EmptyState title="No templates yet" icon={FileText}>
          Start with an email: it&apos;s the first channel that will send for real.{" "}
          <Link href="/outreach/templates/new" className="font-medium text-primary hover:underline">
            Write a template
          </Link>
        </EmptyState>
      )}
    </div>
  );
}
