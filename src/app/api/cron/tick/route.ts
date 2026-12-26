import { getDb } from "@/db";
import { settings } from "@/db/schema";
import { secretMatches } from "@/lib/server/secret";
import { getSettings } from "@/lib/settings";
import { runTick } from "@/lib/tick";

/** Called every 5 minutes (by the sheet's existing Apps Script trigger, or any scheduler). */
export async function POST(req: Request) {
  const given = req.headers.get("x-crm-secret") ?? req.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!secretMatches(given, process.env.CRM_CRON_SECRET)) return Response.json({ ok: false }, { status: 401 });
  const db = await getDb();
  const r = await runTick(db, await getSettings(db));
  await db
    .insert(settings)
    .values({ key: "lastTick", value: { at: new Date().toISOString(), ...r } })
    .onConflictDoUpdate({ target: settings.key, set: { value: { at: new Date().toISOString(), ...r }, updatedAt: new Date() } });
  return Response.json({ ok: true, ...r }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = POST;
