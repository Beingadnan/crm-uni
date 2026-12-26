import { LeadsPage } from "@/components/leads/LeadsPage";
import { readFilters } from "@/lib/server/leadQuery";
import { requireAnyPerm } from "@/lib/server/session";

export const metadata = { title: "All Leads" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { me, db } = await requireAnyPerm("leads.view_all", "leads.view_branch", "leads.view_team");
  return <LeadsPage me={me} db={db} f={readFilters(await searchParams)} mine={false} />;
}
