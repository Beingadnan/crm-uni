import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { campaignMessages, campaigns } from "@/db/schema";
import { Button } from "@/components/ui/button";
import { AuthShell } from "../../sign-in/AuthShell";
import { unsubscribe } from "./actions";

export const metadata = { title: "Unsubscribe", robots: { index: false } };
export const dynamic = "force-dynamic";

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Public: the link at the bottom of campaign emails. Opting out needs a button press, so link scanners can't do it. */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string }> }) {
  const { id } = await params;
  const { done } = await searchParams;
  const db = await getDb();
  const [m] = isUuid(id)
    ? await db.select({ address: campaignMessages.address, channel: campaigns.channel }).from(campaignMessages).innerJoin(campaigns, eq(campaigns.id, campaignMessages.campaignId)).where(eq(campaignMessages.id, id))
    : [];
  return (
    <AuthShell>
      {!m || m.channel !== "email" ? (
        <>
          <h1 className="text-xl">This link isn&apos;t valid</h1>
          <p className="text-sm">To stop emails from Success Mentorix, reply to any of them and ask us to remove you.</p>
        </>
      ) : done ? (
        <>
          <h1 className="text-xl">You&apos;re unsubscribed</h1>
          <p className="text-sm">We won&apos;t send campaign emails to {m.address} again. You can still contact us whenever you like.</p>
        </>
      ) : (
        <>
          <h1 className="text-xl">Stop emails from Success Mentorix?</h1>
          <p className="text-sm">We&apos;ll stop sending campaign emails to {m.address}.</p>
          <form action={unsubscribe}>
            <input type="hidden" name="id" value={id} />
            <Button type="submit">Unsubscribe</Button>
          </form>
        </>
      )}
    </AuthShell>
  );
}
