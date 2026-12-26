import { getDb } from "@/db";
import { partnerEnquiry } from "@/lib/partners";
import type { LeadSource } from "@/db/schema";
import { intakeLead } from "@/lib/intake";
import { sourceEnum } from "@/db/schema";
import { secretMatches } from "@/lib/server/secret";
import { getSettings } from "@/lib/settings";

/**
 * Leads from the website and the Meta sync. Accepts the same body the website already sends to the
 * sheet ({ secret, lead }), so switching the website over is only a change of webhook address.
 */
export async function POST(req: Request) {
  if (Number(req.headers.get("content-length") ?? 0) > 64_000) return json(413, { ok: false, error: "Too large" });
  let body: { secret?: string; lead?: Record<string, unknown> };
  try {
    body = await req.json();
  } catch {
    return json(400, { ok: false, error: "Bad JSON" });
  }
  const secret = req.headers.get("x-crm-secret") ?? body.secret;
  if (!secretMatches(secret, process.env.CRM_INTAKE_SECRET)) return json(401, { ok: false, error: "Unauthorised" });
  const l = body.lead;
  if (!l || typeof l !== "object") return json(400, { ok: false, error: "No lead" });

  if (l.kind === "partner") return json(200, await partnerEnquiry(await getDb(), l));
  const source = pickSource(l);
  const s = (k: string) => (l[k] == null ? undefined : String(l[k]));
  const answers: Record<string, string> = {};
  for (const k of ["specialisation", "level", "organisation", "partnerType", "otpVerified"]) {
    if (l[k] != null && l[k] !== "") answers[k] = String(l[k]).slice(0, 500);
  }
  if (l.answers && typeof l.answers === "object") {
    for (const [k, v] of Object.entries(l.answers as Record<string, unknown>).slice(0, 30)) answers[k.slice(0, 80)] = String(v).slice(0, 1000);
  }
  const tracking: Record<string, string> = {};
  if (l.tracking && typeof l.tracking === "object") {
    for (const [k, v] of Object.entries(l.tracking as Record<string, unknown>).slice(0, 20)) tracking[k.slice(0, 40)] = String(v).slice(0, 500);
  }

  const db = await getDb();
  const cfg = await getSettings(db);
  const r = await intakeLead(
    db,
    {
      name: s("name"),
      phone: s("phone"),
      email: s("email"),
      city: s("city"),
      state: s("state"),
      course: s("courseName") ?? s("course"),
      university: s("university"),
      language: s("language"),
      whatsapp: s("whatsapp"),
      qualification: s("qualification"),
      intake: s("intake") ?? s("start"),
      adSet: s("adSet"),
      campaign: s("campaign") ?? tracking.utm_campaign,
      adName: s("adName"),
      formName: s("formName"),
      page: s("page"),
      externalId: s("leadId"),
      notes: s("notes"),
      campus: s("campus"),
      parentName: s("parentName"),
      parentPhone: s("parentPhone"),
      parentRelation: s("parentRelation"),
      custom:
        l.custom && typeof l.custom === "object"
          ? Object.fromEntries(Object.entries(l.custom as Record<string, unknown>).slice(0, 30).map(([k, v]) => [k.slice(0, 40), String(v).slice(0, 300)]))
          : undefined,
      tracking,
      answers,
    },
    { source, cfg, idempotencyKey: s("leadId") ?? null },
  );

  switch (r.result) {
    case "created":
      return json(200, { ok: true, ref: r.ref });
    case "repeat":
    case "already_received":
      // The website reads "duplicate" as: saved, but do not count another ad conversion.
      return json(200, { ok: true, duplicate: true });
    case "rejected":
      return json(422, { ok: false, error: r.error });
  }
}

function pickSource(l: Record<string, unknown>): LeadSource {
  if (l.kind === "partner") return "partner";
  const c = String(l.channel ?? "").toLowerCase();
  if (c === "meta" || c === "facebook" || c === "instagram") return "meta";
  if (c === "google_ads") return "google_ads";
  if (c === "google" || c === "google ads") return "google_ads";
  const known = sourceEnum.enumValues as readonly string[];
  const k = c.replace(/[\s-]+/g, "_");
  if (known.includes(k) && k !== "partner") return k as LeadSource;
  return "website";
}

function json(status: number, data: unknown) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
