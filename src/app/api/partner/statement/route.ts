import { getSessionState } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";
import { portalData, statement } from "@/lib/partnerPortal";
import { eq } from "drizzle-orm";
import { partners } from "@/db/schema";

const cell = (v: unknown) => {
  const s = String(v ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const r2 = (p: number) => (p / 100).toFixed(2);

/** A partner's own statement as CSV: their records only. */
export async function GET(req: Request) {
  const s = await getSessionState();
  if (s.kind !== "member" || s.me.role !== "partner" || !s.me.partnerId) return new Response("Not found", { status: 404 });
  const u = new URL(req.url);
  const from = u.searchParams.get("from") ?? "";
  const to = u.searchParams.get("to") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return new Response("Bad dates", { status: 400 });
  const [p] = await s.db.select().from(partners).where(eq(partners.id, s.me.partnerId));
  const { students, payouts, pays } = await portalData(s.db, s.me.partnerId);
  const st = statement(payouts, pays, from, to);
  const name = new Map(students.map((x) => [x.id, x]));
  const biz = (await getSettings(s.db)).business;
  const lines = [
    [`${biz.name} partner statement`],
    ...[[biz.address], [biz.email, biz.phone, biz.website], biz.gstin ? [`GSTIN ${biz.gstin}`] : []].filter((l) => l.some(Boolean)),
    ["Partner", p?.company || p?.name || "", `P-${p?.code ?? ""}`],
    ["Period", from, to],
    ["Generated", new Date().toISOString()],
    ["Currency", "INR"],
    [],
    ["Opening balance", r2(st.opening)],
    ["New commission booked", r2(st.eligible)],
    ["Approved", r2(st.approved)],
    ["Payments received", r2(st.paid)],
    ["Closing balance", r2(st.closing)],
    [],
    ["Student", "Student ID", "Commission status", "Amount", "Approved on"],
    ...payouts
      .filter((o) => o.status !== "cancelled")
      .map((o) => {
        const st = o.leadId ? name.get(o.leadId) : undefined;
        return [st?.name ?? "", st ? `S-${st.ref}` : "", st?.commission.label ?? o.status, r2(o.amountPaise), o.approvedAt?.toISOString().slice(0, 10) ?? ""];
      }),
    [],
    ["Payment ID", "Date", "Amount", "Method", "Reference", "Result"],
    ...pays.filter((x) => x.paidOn >= from && x.paidOn <= to).map((x) => [`PAY-${x.ref}`, x.paidOn, r2(x.amountPaise), x.method ?? "", x.reference ?? "", x.status]),
  ];
  return new Response(lines.map((l) => l.map(cell).join(",")).join("\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="statement-${from}-to-${to}.csv"`, "Cache-Control": "private, no-store" },
  });
}
