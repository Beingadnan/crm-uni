import { redirect } from "next/navigation";
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { PageHeader } from "@/components/common/bits";
import { OutreachTabs } from "@/components/outreach/bits";
import { CampaignWizard } from "@/components/outreach/CampaignWizard";
import { messageTemplates, sourceEnum, statuses, teamMembers } from "@/db/schema";
import { toLocalInput } from "@/lib/format";
import { visibleOwners } from "@/lib/leadActions";
import { AUDIENCE_VIEWS, canApproveTemplates, canSendCampaigns } from "@/lib/outreach";
import { can } from "@/lib/permissions";
import { requireMember } from "@/lib/server/session";
import { SOURCE_LABEL } from "@/lib/sources";

export const metadata = { title: "New campaign" };
export const dynamic = "force-dynamic";

/** The earliest time the schedule picker allows: five minutes from now, India time. */
function soonest() {
  return toLocalInput(new Date(Date.now() + 5 * 60_000));
}

export default async function NewCampaign({ searchParams }: { searchParams: Promise<{ picked?: string }> }) {
  const { me, db } = await requireMember();
  if (!canSendCampaigns(me)) redirect("/");
  const templates = await db
    .select({ id: messageTemplates.id, channel: messageTemplates.channel, name: messageTemplates.name, subject: messageTemplates.subject, body: messageTemplates.body, imagePath: messageTemplates.imagePath })
    .from(messageTemplates)
    .where(eq(messageTemplates.status, "approved"))
    .orderBy(asc(messageTemplates.name));
  const stageRows = await db.select({ key: statuses.key, label: statuses.label }).from(statuses).where(and(eq(statuses.isJunk, false), eq(statuses.active, true))).orderBy(asc(statuses.sort));
  const owners = await visibleOwners(db, me);
  const people = await db
    .select({ id: teamMembers.id, name: teamMembers.name })
    .from(teamMembers)
    .where(and(isNull(teamMembers.deletedAt), ne(teamMembers.role, "partner"), owners === "all" ? undefined : inArray(teamMembers.id, owners.length ? owners : ["00000000-0000-0000-0000-000000000000"])))
    .orderBy(asc(teamMembers.name));

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="New campaign" description="Four steps: pick the channel and message, choose who gets it, then check and send." />
      <OutreachTabs active="/outreach" />
      <CampaignWizard
        templates={templates}
        views={Object.entries(AUDIENCE_VIEWS).map(([value, label]) => ({ value, label }))}
        stages={stageRows.map((s) => ({ value: s.key, label: s.label }))}
        sources={can(me, "leads.view_source") ? sourceEnum.enumValues.map((v) => ({ value: v, label: SOURCE_LABEL[v] ?? v })) : null}
        owners={people.map((p) => ({ value: p.id, label: p.name }))}
        minSchedule={soonest()}
        canApprove={canApproveTemplates(me)}
        fromLeads={!!(await searchParams).picked}
      />
    </div>
  );
}
