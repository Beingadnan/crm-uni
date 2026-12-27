"use server";

import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { campaignMessages, campaigns } from "@/db/schema";
import { optOut } from "@/lib/outreach";

export async function unsubscribe(f: FormData) {
  const id = String(f.get("id") ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) redirect("/sign-in");
  const db = await getDb();
  const [m] = await db
    .select({ address: campaignMessages.address, leadId: campaignMessages.leadId, channel: campaigns.channel })
    .from(campaignMessages)
    .innerJoin(campaigns, eq(campaigns.id, campaignMessages.campaignId))
    .where(eq(campaignMessages.id, id));
  if (m?.channel === "email" && m.address) await optOut(db, { channel: "email", address: m.address, leadId: m.leadId, reason: "Unsubscribe link" });
  redirect(`/unsubscribe/${id}?done=1`);
}
