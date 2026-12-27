import { redirect } from "next/navigation";
import { desc, eq, ilike, or } from "drizzle-orm";
import { PageHeader } from "@/components/common/bits";
import { OutreachTabs } from "@/components/outreach/bits";
import { AddOptOut, RemoveOptOut } from "@/components/outreach/Controls";
import { Input } from "@/components/ui/input";
import { contactOptouts, leads } from "@/db/schema";
import { canApproveTemplates, canSendCampaigns } from "@/lib/outreach";
import { requireMember } from "@/lib/server/session";

export const metadata = { title: "Opt-outs" };
export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const CH: Record<string, string> = { all: "Everything", email: "Email", whatsapp: "WhatsApp", sms: "SMS", voice: "Voice calls" };

export default async function OptOutsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { me, db } = await requireMember();
  if (!canSendCampaigns(me)) redirect("/");
  const q = (await searchParams).q?.trim().slice(0, 100) ?? "";
  const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const rows = await db
    .select({ o: contactOptouts, name: leads.name })
    .from(contactOptouts)
    .leftJoin(leads, eq(leads.id, contactOptouts.leadId))
    .where(q ? or(ilike(contactOptouts.address, like), ilike(leads.name, like)) : undefined)
    .orderBy(desc(contactOptouts.createdAt))
    .limit(300);
  const canRemove = canApproveTemplates(me);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Opt-outs" description="People who asked not to get campaign messages. Every campaign skips them on its own." />
      <OutreachTabs active="/outreach/opt-outs" />
      <AddOptOut />
      <section className="overflow-x-auto rounded-2xl border bg-card">
        <form className="flex items-center gap-2 border-b p-3" role="search">
          <Input name="q" defaultValue={q} placeholder="Search email, mobile or name" className="max-w-xs" aria-label="Search opt-outs" />
        </form>
        {rows.length ? (
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="px-4 py-2 font-medium">Address</th>
                <th className="px-3 py-2 font-medium">Stops</th>
                <th className="px-3 py-2 font-medium">Why</th>
                <th className="px-3 py-2 font-medium">Since</th>
                {canRemove ? <th className="w-12 px-2 py-2" /> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ o, name }) => (
                <tr key={o.id} className="border-b last:border-0">
                  <td className="px-4 py-2.5">
                    <span className="font-medium">{o.address}</span>
                    {name ? <span className="block text-xs text-muted-foreground">{name}</span> : null}
                  </td>
                  <td className="px-3 py-2.5">{CH[o.channel] ?? o.channel}</td>
                  <td className="px-3 py-2.5 text-muted-foreground">{o.reason}</td>
                  <td className="px-3 py-2.5 text-muted-foreground">{dateFmt.format(o.createdAt)}</td>
                  {canRemove ? (
                    <td className="px-2 py-1.5">
                      <RemoveOptOut id={o.id} address={o.address} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">{q ? "No match." : "Nobody has opted out yet."}</p>
        )}
      </section>
    </div>
  );
}
