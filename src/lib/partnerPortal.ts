import { asc, desc, eq, inArray } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { applications, leads, partnerPayments, partnerPayouts, statuses } from "../db/schema.ts";

import { MILESTONES, milestoneOf } from "./partnerMilestones.ts";
export { MILESTONES, milestoneOf };

export type CommissionView = { status: string; label: string; amountPaise: number | null; paidPaise: number; approvedAt: string | null; paidOn: string | null };

export function commissionView(o: { status: string; amountPaise: number; approvedAt: Date | null; paidOn: string | null } | undefined, paid: number): CommissionView {
  if (!o || o.status === "cancelled") return { status: "none", label: "Not generated yet", amountPaise: null, paidPaise: 0, approvedAt: null, paidOn: null };
  const label = o.status === "approved" && paid > 0 ? "Partly paid" : { pending: "Waiting for approval", approved: "Approved", paid: "Paid", on_hold: "On hold", rejected: "Not payable" }[o.status] ?? o.status;
  return { status: o.status, label, amountPaise: o.status === "rejected" ? null : o.amountPaise, paidPaise: o.status === "paid" ? o.amountPaise : paid, approvedAt: o.approvedAt?.toISOString() ?? null, paidOn: o.paidOn };
}

/** Everything the portal shows, always filtered by this partner's id. */
export async function portalData(db: DB, partnerId: string) {
  const [rows, sts, payouts, pays] = await Promise.all([
    db
      .select({ id: leads.id, ref: leads.ref, name: leads.name, phone: leads.phone, email: leads.email, course: leads.course, university: leads.university, statusKey: leads.statusKey, createdAt: leads.createdAt, stageChangedAt: leads.stageChangedAt })
      .from(leads)
      .where(eq(leads.partnerId, partnerId))
      .orderBy(desc(leads.createdAt))
      .limit(2000),
    db.select().from(statuses).orderBy(asc(statuses.sort)),
    db.select().from(partnerPayouts).where(eq(partnerPayouts.partnerId, partnerId)),
    db.select().from(partnerPayments).where(eq(partnerPayments.partnerId, partnerId)).orderBy(desc(partnerPayments.paidOn)),
  ]);
  const stage = new Map(sts.map((s) => [s.key, s]));
  const paidBy = new Map<string, number>();
  for (const x of pays) if (x.status === "paid") paidBy.set(x.payoutId, (paidBy.get(x.payoutId) ?? 0) + x.amountPaise);
  const payoutBy = new Map(payouts.filter((o) => o.leadId).map((o) => [o.leadId!, o]));
  const students = rows.map((l) => {
    const o = payoutBy.get(l.id);
    return { ...l, stageChangedAt: l.stageChangedAt ?? l.createdAt, ...milestoneOf(stage.get(l.statusKey)), commission: commissionView(o, o ? (paidBy.get(o.id) ?? 0) : 0), payoutId: o?.id ?? null };
  });
  const apps = rows.length
    ? await db
        .select({ leadId: applications.leadId, university: applications.university, course: applications.course, status: applications.status, submittedAt: applications.submittedAt })
        .from(applications)
        .where(inArray(applications.leadId, rows.map((r) => r.id)))
    : [];
  const sum = (f: (o: (typeof payouts)[number]) => boolean) => payouts.filter(f).reduce((n, o) => n + o.amountPaise, 0);
  const paidTotal = sum((o) => o.status === "paid") + payouts.filter((o) => o.status === "approved").reduce((n, o) => n + (paidBy.get(o.id) ?? 0), 0);
  const totals = {
    referred: students.length,
    newOnes: students.filter((s) => s.step === 0 && !s.closed).length,
    inProgress: students.filter((s) => !s.closed && s.step > 0 && s.step < 6).length,
    submitted: students.filter((s) => !s.closed && s.step >= 4 && s.step < 6).length,
    admitted: students.filter((s) => s.step === 6).length,
    notConverted: students.filter((s) => !!s.closed).length,
    pending: sum((o) => o.status === "pending"),
    approved: sum((o) => o.status === "approved"),
    paid: paidTotal,
    outstanding: sum((o) => o.status === "approved") - payouts.filter((o) => o.status === "approved").reduce((n, o) => n + (paidBy.get(o.id) ?? 0), 0),
  };
  return { students, apps, payouts, pays, totals };
}

/** A statement for a date range: opening and closing balances from approvals and payments. */
export function statement(payouts: { status: string; amountPaise: number; approvedAt: Date | null; createdAt: Date }[], pays: { status: string; amountPaise: number; paidOn: string }[], from: string, to: string) {
  const day = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const ok = payouts.filter((o) => o.status === "approved" || o.status === "paid");
  const approvedBy = (cut: string, start = "0000") => ok.filter((o) => o.approvedAt && day(o.approvedAt) >= start && day(o.approvedAt) < cut).reduce((n, o) => n + o.amountPaise, 0);
  const paidBy = (cut: string, start = "0000") => pays.filter((p) => p.status === "paid" && p.paidOn >= start && p.paidOn < cut).reduce((n, p) => n + p.amountPaise, 0);
  const next = new Date(new Date(`${to}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
  const opening = approvedBy(from) - paidBy(from);
  const approved = approvedBy(next, from);
  const paid = paidBy(next, from);
  const eligible = payouts.filter((o) => day(o.createdAt) >= from && day(o.createdAt) < next && o.status !== "cancelled" && o.status !== "rejected").reduce((n, o) => n + o.amountPaise, 0);
  return { opening, eligible, approved, paid, closing: opening + approved - paid };
}

