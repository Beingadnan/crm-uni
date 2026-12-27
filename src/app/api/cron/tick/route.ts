import { getDb } from "@/db";
import { settings } from "@/db/schema";
import { secretMatches } from "@/lib/server/secret";
import { getSettings } from "@/lib/settings";
import { runTick } from "@/lib/tick";
import { sendBatch } from "@/lib/outreach";

/** Called every 5 minutes (by the sheet's existing Apps Script trigger, or any scheduler). */
export async function POST(req: Request) {
  const given = req.headers.get("x-crm-secret") ?? req.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!secretMatches(given, process.env.CRM_CRON_SECRET)) return Response.json({ ok: false }, { status: 401 });
  const db = await getDb();
  const r = await runTick(db, await getSettings(db));
  // Campaign messages go out in batches; a failure here never stops lead work.
  const outreach = await sendBatch(db).catch((e) => (console.error("[outreach] batch failed", e instanceof Error ? e.message : e), { sent: 0, failed: 0 }));
  await db
    .insert(settings)
    .values({ key: "lastTick", value: { at: new Date().toISOString(), ...r } })
    .onConflictDoUpdate({ target: settings.key, set: { value: { at: new Date().toISOString(), ...r }, updatedAt: new Date() } });
  return Response.json({ ok: true, ...r, outreach }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = POST;
