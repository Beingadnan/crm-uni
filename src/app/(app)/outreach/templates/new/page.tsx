import { redirect } from "next/navigation";
import { PageHeader } from "@/components/common/bits";
import { OutreachTabs } from "@/components/outreach/bits";
import { TemplateEditor } from "@/components/outreach/TemplateEditor";
import { canApproveTemplates, canSendCampaigns } from "@/lib/outreach";
import { requireMember } from "@/lib/server/session";

export const metadata = { title: "New template" };

export default async function NewTemplate() {
  const { me } = await requireMember();
  if (!canSendCampaigns(me)) redirect("/");
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="New template" description="Saved as a draft. The owner or an admin approves it before it can be sent." />
      <OutreachTabs active="/outreach/templates" />
      <TemplateEditor value={{ channel: "email", name: "", subject: "", body: "", providerRef: null, status: "draft", heroRef: null }} canApprove={canApproveTemplates(me)} canEdit />
    </div>
  );
}
