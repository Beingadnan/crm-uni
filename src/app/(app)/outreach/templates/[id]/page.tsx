import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { TemplateEditor } from "@/components/outreach/TemplateEditor";
import { messageTemplates, teamMembers } from "@/db/schema";
import { canApproveTemplates, canSendCampaigns } from "@/lib/outreach";
import { requireMember } from "@/lib/server/session";

export const metadata = { title: "Template" };
export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { me, db } = await requireMember();
  if (!canSendCampaigns(me)) redirect("/");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [row] = await db
    .select({ t: messageTemplates, approver: teamMembers.name })
    .from(messageTemplates)
    .leftJoin(teamMembers, eq(teamMembers.id, messageTemplates.approvedById))
    .where(eq(messageTemplates.id, id));
  if (!row) notFound();
  const { t, approver } = row;
  return (
    <div className="flex flex-col gap-5">
      <Link href="/outreach/templates" className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All templates
      </Link>
      <PageHeader title={t.name} description={t.status === "archived" ? "Archived. It can't be picked for new campaigns." : undefined} />
      <TemplateEditor
        value={{
          id: t.id,
          channel: t.channel,
          name: t.name,
          subject: t.subject,
          body: t.body,
          providerRef: t.providerRef,
          imagePath: t.imagePath,
          status: t.status,
          heroRef: t.heroRef,
          approvedBy: approver,
          approvedAt: t.approvedAt ? dateFmt.format(t.approvedAt) : null,
        }}
        canApprove={canApproveTemplates(me)}
        canEdit={t.status !== "archived"}
      />
    </div>
  );
}
