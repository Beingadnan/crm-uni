import { visibleOwners } from "@/lib/leadActions";
import { can } from "@/lib/permissions";
import { employeeReport, employeeReportCsv } from "@/lib/reports";
import { readRange } from "@/lib/server/analytics";
import { getSessionState } from "@/lib/server/session";

/** The Reports table as CSV (opens in Excel), for the same period, team and people the viewer can see. */
export async function GET(req: Request) {
  const s = await getSessionState();
  if (s.kind !== "member" || !can(s.me, "reports.view")) return new Response("Forbidden", { status: 403 });
  const { me, db } = s;
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const r = readRange(sp);
  const team = /^[0-9a-f-]{36}$/i.test(sp.team ?? "") ? sp.team : "";
  const rows = await employeeReport(db, await visibleOwners(db, me), r, team);
  const day = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const name = `employee-report_${day(r.from)}_to_${day(new Date(r.to.getTime() - 1))}.csv`;
  // BOM so Excel reads ₹ and Indian names correctly.
  return new Response("\uFEFF" + employeeReportCsv(rows), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" },
  });
}
