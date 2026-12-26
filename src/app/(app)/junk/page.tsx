import { LeadsPage } from "@/components/leads/LeadsPage";
import { can } from "@/lib/permissions";
import { readFilters } from "@/lib/server/leadQuery";
import { requireMember } from "@/lib/server/session";

export const metadata = { title: "Junk" };

/** Students marked Junk: put aside, to call again when there is time. Counsellors see their own. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { me, db } = await requireMember();
  const mine = !(can(me, "leads.view_all") || can(me, "leads.view_branch") || can(me, "leads.view_team"));
  return <LeadsPage me={me} db={db} f={{ ...readFilters(await searchParams), view: "junk" }} mine={mine} title="Junk" />;
}
