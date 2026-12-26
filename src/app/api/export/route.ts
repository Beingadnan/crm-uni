import { asc, desc } from "drizzle-orm";
import Papa from "papaparse";
import { auditLog, leads, statuses, teamMembers } from "@/db/schema";
import { sourceLabel } from "@/lib/intake";
import { can } from "@/lib/permissions";
import { leadWhere, readFilters } from "@/lib/server/leadQuery";
import { getSessionState } from "@/lib/server/session";
import { seesSource } from "@/lib/sourceAccess";

/** CSV of the filtered leads, for roles allowed to export. Cells that start like a formula are escaped. */
export async function GET(req: Request) {
  const s = await getSessionState();
  if (s.kind !== "member" || !can(s.me, "leads.export")) return new Response("Forbidden", { status: 403 });
  const { me, db } = s;
  const url = new URL(req.url);
  const sp = Object.fromEntries(url.searchParams);
  const src = seesSource(me);
  const filters = readFilters(sp);
  if (!src) {
    delete filters.source;
    delete filters.campaign;
  }
  const where = await leadWhere(db, me, filters, { mine: sp.mine === "1" });
  const [rows, sts, team] = await Promise.all([
    db.select().from(leads).where(where).orderBy(desc(leads.createdAt)).limit(50_000),
    db.select().from(statuses).orderBy(asc(statuses.sort)),
    db.select().from(teamMembers),
  ]);
  const st = new Map(sts.map((x) => [x.key, x.label]));
  const who = new Map(team.map((t) => [t.id, t.name]));
  const safe = (v: unknown) => {
    const t = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
    return /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
  };
  const data = rows.map((l) => ({
    Number: l.ref,
    Received: safe(l.createdAt),
    Name: safe(l.name),
    Mobile: safe(l.phone ?? l.phoneRaw),
    WhatsApp: safe(l.whatsapp),
    Email: safe(l.email),
    City: safe(l.city),
    State: safe(l.state),
    Qualification: safe(l.qualification),
    Course: safe(l.course),
    University: safe(l.university),
    "Wants to start": safe(l.intake),
    // Source columns only for the owner.
    ...(src
      ? {
          Source: sourceLabel(l.source),
          "Source detail": safe(l.sourceDetail),
          Campaign: safe(l.campaign),
          "Ad set": safe(l.adSet),
          Ad: safe(l.adName),
          "UTM source": safe(l.tracking.utm_source),
          "UTM medium": safe(l.tracking.utm_medium),
          "UTM campaign": safe(l.tracking.utm_campaign),
        }
      : {}),
    Stage: st.get(l.statusKey) ?? l.statusKey,
    "Reason lost": safe(l.closeReason),
    Priority: l.priority,
    Score: l.score,
    Tags: safe(l.tags.join(", ")),
    Counsellor: l.ownerId ? safe(who.get(l.ownerId)) : "",
    Calls: l.attempts,
    "Next follow-up": safe(l.nextFollowUpAt),
    Enquiries: l.enquiryCount,
  }));
  await db.insert(auditLog).values({ actorId: me.id, action: "export", entity: "lead", data: { rows: data.length, filters: sp } });
  return new Response("\uFEFF" + Papa.unparse(data), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
