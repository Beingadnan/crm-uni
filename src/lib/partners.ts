import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { activities, leads, partnerPayouts, partners, payments, teamMembers, type Lead } from "../db/schema.ts";
import { notify } from "./notify.ts";
import { normalizeEmail, normalizePhone } from "./phone.ts";

/**
 * When a partner's student is admitted, a pending payout is booked once (unique per student).
 * Flat: the partner's fixed amount. Percent: of the fees recorded so far, or of the agreed fee if larger.
 */
export async function bookCommission(tx: DB, lead: Lead, now = new Date()) {
  if (!lead.partnerId) return null;
  const [p] = await tx.select().from(partners).where(eq(partners.id, lead.partnerId));
  if (!p) return null;
  let amount = 0;
  if (p.commissionType === "flat") amount = p.commissionValue;
  else {
    const [{ paid }] = await tx
      .select({ paid: sql<number>`coalesce(sum(${payments.amountPaise}), 0)::int` })
      .from(payments)
      .where(eq(payments.leadId, lead.id));
    const base = Math.max(paid, lead.feeTotalPaise ?? 0);
    amount = Math.round((base * p.commissionValue) / 10_000);
  }
  const ins = await tx
    .insert(partnerPayouts)
    .values({ partnerId: p.id, leadId: lead.id, amountPaise: amount, calculatedPaise: amount, status: "pending", note: "Booked on admission", createdAt: now, updatedAt: now })
    .onConflictDoNothing()
    .returning({ id: partnerPayouts.id });
  if (!ins.length) return null;
  await tx.insert(activities).values({
    leadId: lead.id,
    type: "edited",
    body: `Commission booked for ${p.company || p.name}`,
    meta: { payout: ins[0].id, amountPaise: amount },
    createdAt: now,
  });
  const finance = await tx
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(and(eq(teamMembers.active, true), inArray(teamMembers.role, ["finance", "admin", "super_admin"])));
  await notify(tx, [...finance.map((f) => f.id), p.managerId], {
    type: "stage_alert",
    leadId: lead.id,
    title: `Commission due: ${p.company || p.name}`,
    body: `${lead.name} was admitted`,
  }, now);
  return ins[0].id;
}

/** A % commission still pending or approved follows the fees: called after a fee is recorded. */
export async function refreshCommission(db: DB, leadId: string, now = new Date()) {
  const [row] = await db
    .select({ o: partnerPayouts, p: partners, fee: leads.feeTotalPaise })
    .from(partnerPayouts)
    .innerJoin(partners, eq(partners.id, partnerPayouts.partnerId))
    .innerJoin(leads, eq(leads.id, partnerPayouts.leadId))
    .where(and(eq(partnerPayouts.leadId, leadId), inArray(partnerPayouts.status, ["pending", "approved"])));
  if (!row || row.p.commissionType !== "percent") return null;
  const [{ paid }] = await db
    .select({ paid: sql<number>`coalesce(sum(${payments.amountPaise}), 0)::int` })
    .from(payments)
    .where(eq(payments.leadId, leadId));
  const amount = Math.round((Math.max(paid, row.fee ?? 0) * row.p.commissionValue) / 10_000);
  if (amount === row.o.amountPaise) return amount;
  // Only a commission not yet approved follows the fees; an approved one keeps its agreed amount.
  if (row.o.status !== "pending") return row.o.amountPaise;
  await db.update(partnerPayouts).set({ amountPaise: amount, calculatedPaise: amount, updatedAt: now }).where(eq(partnerPayouts.id, row.o.id));
  return amount;
}

/** Totals per partner for lists and the partner's own dashboard. */
export async function partnerStats(db: DB, partnerIds?: string[]) {
  const res = await db.execute(sql`
    select p.id,
      (select count(*) from leads l where l.partner_id = p.id)::int as students,
      (select count(*) from leads l join statuses s on s.key = l.status_key where l.partner_id = p.id and not s.is_closed and not s.is_admitted and not s.is_enrolled)::int as open,
      (select count(*) from leads l join statuses s on s.key = l.status_key where l.partner_id = p.id and s.is_admitted)::int as admitted,
      (select coalesce(sum(amount_paise), 0) from partner_payouts o where o.partner_id = p.id and o.status = 'pending')::bigint as pending,
      (select coalesce(sum(amount_paise), 0) from partner_payouts o where o.partner_id = p.id and o.status = 'approved')::bigint as approved,
      (select coalesce(sum(amount_paise), 0) from partner_payouts o where o.partner_id = p.id and o.status in ('pending', 'approved'))::bigint as due,
      ((select coalesce(sum(amount_paise), 0) from partner_payouts o where o.partner_id = p.id and o.status = 'paid')
        + (select coalesce(sum(x.amount_paise), 0) from partner_payments x join partner_payouts o on o.id = x.payout_id where x.partner_id = p.id and x.status = 'paid' and o.status <> 'paid'))::bigint as paid,
      (select count(*) from leads l join statuses s on s.key = l.status_key where l.partner_id = p.id and s.is_applied)::int as applied,
      (select max(l.created_at) from leads l where l.partner_id = p.id) as last_student
    from partners p
    ${partnerIds ? sql`where p.id in (${sql.join(partnerIds.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``}`);
  const rows = (res as unknown as { rows: { id: string; students: number; open: number; admitted: number; applied: number; pending: string; approved: string; due: string; paid: string; last_student: string | null }[] }).rows;
  return new Map(rows.map((r) => [r.id, { ...r, pending: Number(r.pending), approved: Number(r.approved), due: Number(r.due), paid: Number(r.paid) }]));
}

export const PARTNER_STATUS_LABEL = {
  prospect: "Prospect",
  agreement_sent: "Agreement sent",
  active: "Active",
  inactive: "Inactive",
} as const;

export function commissionText(p: { commissionType: "flat" | "percent"; commissionValue: number }) {
  if (!p.commissionValue) return "Not set";
  return p.commissionType === "flat"
    ? `₹${(p.commissionValue / 100).toLocaleString("en-IN")} per admission`
    : `${(p.commissionValue / 100).toLocaleString("en-IN")}% of fees`;
}

export async function leadIdsOfPartner(db: DB, partnerId: string) {
  return (await db.select({ id: leads.id }).from(leads).where(eq(leads.partnerId, partnerId))).map((r) => r.id);
}

/** Someone who wants to become an admission partner: a partner prospect, not a student lead. */
export async function partnerEnquiry(db: DB, l: Record<string, unknown>, now = new Date()) {
  const t = (k: string, n = 160) => (l[k] == null ? null : String(l[k]).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n) || null);
  const phone = normalizePhone(t("phone"));
  const email = normalizeEmail(t("email"));
  if (!phone && !email) return { ok: false, error: "A valid mobile number or email is needed" };
  const [existing] = await db
    .select()
    .from(partners)
    .where(or(phone ? eq(partners.phone, phone) : undefined, email ? sql`lower(${partners.email}) = ${email}` : undefined))
    .limit(1);
  if (existing) {
    await db
      .update(partners)
      .set({ notes: [existing.notes, `Enquired again from the website ${now.toISOString().slice(0, 10)}`].filter(Boolean).join("\n").slice(0, 4000), updatedAt: now })
      .where(eq(partners.id, existing.id));
    return { ok: true, duplicate: true };
  }
  const [p] = await db
    .insert(partners)
    .values({
      name: t("name", 120) ?? "Unknown",
      company: t("organisation", 160),
      phone,
      email,
      city: t("city", 80),
      kind: t("partnerType", 80),
      status: "prospect",
      source: "website",
      notes: t("page", 300) ? `Enquired from ${t("page", 300)}` : null,
    })
    .returning();
  const admins = await db
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(and(eq(teamMembers.active, true), inArray(teamMembers.role, ["super_admin", "admin", "branch_manager"])));
  await notify(db, admins.map((a) => a.id), { type: "unassigned", title: `New partner enquiry: ${p.company || p.name}`, body: [p.city, p.kind].filter(Boolean).join(", ") || null });
  return { ok: true, ref: `P-${p.code}` };
}

