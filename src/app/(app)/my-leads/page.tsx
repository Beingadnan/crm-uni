import { LeadsPage } from "@/components/leads/LeadsPage";
import { readFilters } from "@/lib/server/leadQuery";
import { requireMember } from "@/lib/server/session";

export const metadata = { title: "My Leads" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { me, db } = await requireMember();
  return <LeadsPage me={me} db={db} f={readFilters(await searchParams)} mine />;
}
