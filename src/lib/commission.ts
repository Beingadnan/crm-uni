import { and, eq, inArray, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { activities, partnerPayments, partnerPayouts, partnerRequests, partners, teamMembers, type Payout } from "../db/schema.ts";
import { ActionError } from "./leadActions.ts";
import { notify } from "./notify.ts";
import { can, type Actor } from "./permissions.ts";

import { COMMISSION_LABEL, PARTNER_REQUEST_KINDS, PARTNER_REQUEST_LABEL, PAYMENT_METHODS } from "./commissionMeta.ts";
export { COMMISSION_LABEL, PARTNER_REQUEST_KINDS, PARTNER_REQUEST_LABEL, PAYMENT_METHODS };

async function partnerLogins(db: DB, partnerId: string) {
  return (await db.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.partnerId, partnerId), eq(teamMembers.active, true)))).map((r) => r.id);
}

/** Paid so far against each commission (failed and cancelled payments don't count). */
export async function paidSoFar(db: DB, payoutIds: string[]) {
  if (!payoutIds.length) return new Map<string, number>();
  const rows = await db
    .select({ id: partnerPayments.payoutId, n: sql<number>`coalesce(sum(${partnerPayments.amountPaise}), 0)::int` })
    .from(partnerPayments)
    .where(and(inArray(partnerPayments.payoutId, payoutIds), eq(partnerPayments.status, "paid")))
    .groupBy(partnerPayments.payoutId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

/** Approve, hold, reject or cancel. A changed amount or a refusal needs a reason; the first amount is kept. */
export async function decideCommission(
  db: DB,
  a: Actor,
  id: string,
  to: "pending" | "approved" | "on_hold" | "rejected" | "cancelled",
  opts: { amountPaise?: number | null; reason?: string | null },
  now = new Date(),
) {
  if (!can(a, "payments.manage")) throw new ActionError("Only finance can change commissions");
  const [o] = await db.select().from(partnerPayouts).where(eq(partnerPayouts.id, id));
  if (!o) throw new ActionError("Unknown commission");
  if (o.status === "paid") throw new ActionError("A paid commission can't be changed");
  const paid = (await paidSoFar(db, [o.id])).get(o.id) ?? 0;
  if (paid > 0 && to !== "approved") throw new ActionError("Part of this commission is paid already, so it stays approved");
  const reason = opts.reason?.trim().slice(0, 300) || null;
  const amount = opts.amountPaise && opts.amountPaise > 0 ? opts.amountPaise : o.amountPaise;
  if (to === "approved" && !amount) throw new ActionError("Enter the commission amount");
  if (amount !== o.amountPaise && !reason) throw new ActionError("Say why the amount is different");
  if ((to === "on_hold" || to === "rejected") && !reason) throw new ActionError("Say why");
  if (amount < paid) throw new ActionError("The amount can't be less than what is already paid");
  const [u] = await db
    .update(partnerPayouts)
    .set({
      status: to,
      amountPaise: amount,
      calculatedPaise: o.calculatedPaise ?? o.amountPaise,
      reason: reason ?? o.reason,
      ...(to === "approved" ? { approvedAt: now, approvedBy: a.id } : {}),
      updatedBy: a.id,
      updatedAt: now,
    })
    .where(eq(partnerPayouts.id, id))
    .returning();
  if (o.leadId) {
    await db.insert(activities).values({ leadId: o.leadId, actorId: a.id, type: "edited", body: `Commission ${COMMISSION_LABEL[to].toLowerCase()}${amount !== o.amountPaise ? `, ₹${(amount / 100).toLocaleString("en-IN")}` : ""}`, meta: { payout: id, from: o.status, to, reason }, createdAt: now });
  }
  if (to === "approved" || to === "rejected" || to === "on_hold") {
    await notify(db, await partnerLogins(db, o.partnerId), { type: "stage_alert", leadId: null, title: `Commission ${COMMISSION_LABEL[to].toLowerCase()}`, body: `₹${(amount / 100).toLocaleString("en-IN")}` }, now);
  }
  return u;
}

/** Money sent (or a failed attempt). Full payment closes the commission; part payment leaves the rest due. */
export async function recordPartnerPayment(
  db: DB,
  a: Actor,
  input: { payoutId: string; amountPaise: number; method: string | null; reference: string; paidOn: string; status: "paid" | "failed"; note?: string | null },
  now = new Date(),
) {
  if (!can(a, "payments.manage")) throw new ActionError("Only finance can record payments");
  const [o] = await db.select().from(partnerPayouts).where(eq(partnerPayouts.id, input.payoutId));
  if (!o) throw new ActionError("Unknown commission");
  if (o.status !== "approved") throw new ActionError("Approve the commission before paying it");
  const ref = input.reference.trim().slice(0, 120);
  if (!ref) throw new ActionError("Add the bank or UPI reference");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn)) throw new ActionError("Pick the payment date");
  if (!(input.amountPaise > 0)) throw new ActionError("Enter the amount");
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    // Lock the commission so two clicks can't pay it twice.
    await tx.execute(sql`select id from partner_payouts where id = ${o.id} for update`);
    const [dup] = await tx.select({ id: partnerPayments.id }).from(partnerPayments).where(and(eq(partnerPayments.payoutId, o.id), eq(partnerPayments.reference, ref), eq(partnerPayments.status, "paid")));
    if (dup && input.status === "paid") throw new ActionError("A payment with this reference is already recorded");
    const paid = (await paidSoFar(tx, [o.id])).get(o.id) ?? 0;
    if (input.status === "paid" && paid + input.amountPaise > o.amountPaise) throw new ActionError(`Only ₹${((o.amountPaise - paid) / 100).toLocaleString("en-IN")} is left to pay`);
    const [row] = await tx
      .insert(partnerPayments)
      .values({ partnerId: o.partnerId, payoutId: o.id, amountPaise: input.amountPaise, status: input.status, method: input.method, reference: ref, paidOn: input.paidOn, note: input.note?.trim().slice(0, 300) || null, createdBy: a.id, createdAt: now })
      .returning();
    const total = input.status === "paid" ? paid + input.amountPaise : paid;
    if (total >= o.amountPaise) await tx.update(partnerPayouts).set({ status: "paid", paidOn: input.paidOn, reference: ref, updatedBy: a.id, updatedAt: now }).where(eq(partnerPayouts.id, o.id));
    const amt = `₹${(input.amountPaise / 100).toLocaleString("en-IN")}`;
    await notify(tx, await partnerLogins(tx, o.partnerId), { type: "payment", leadId: null, title: input.status === "paid" ? `Payment sent: ${amt}` : `Payment of ${amt} failed; we will try again`, body: input.status === "paid" ? `Reference ${ref}` : null }, now);
    if (input.status === "failed") {
      const fin = await tx.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.active, true), inArray(teamMembers.role, ["finance", "super_admin"])));
      await notify(tx, fin.map((f) => f.id).filter((x) => x !== a.id), { type: "payment", leadId: o.leadId, title: `Partner payment failed: ${amt}` }, now);
    }
    return { row, fullyPaid: total >= o.amountPaise };
  });
}

/** A partner asks a question or raises a dispute. */
export async function createPartnerRequest(db: DB, a: Actor, input: { kind: string; note: string; leadId?: string | null }, now = new Date()) {
  if (a.role !== "partner" || !a.partnerId) throw new ActionError("Only partner logins can send this");
  if (!(PARTNER_REQUEST_KINDS as readonly string[]).includes(input.kind)) throw new ActionError("Pick what it is about");
  const note = input.note.trim().slice(0, 2000);
  if (note.length < 5) throw new ActionError("Describe the issue");
  let leadId: string | null = null;
  if (input.leadId) {
    const [l] = await db.execute(sql`select id from leads where id = ${input.leadId} and partner_id = ${a.partnerId}`).then((r) => (r as unknown as { rows: { id: string }[] }).rows);
    if (!l) throw new ActionError("Pick one of your students");
    leadId = l.id;
  }
  const [row] = await db.insert(partnerRequests).values({ partnerId: a.partnerId, leadId, kind: input.kind, note, createdAt: now }).returning();
  await notifyPartnerTeam(db, a.partnerId, `Partner request: ${input.kind}`, note.slice(0, 140), leadId, now);
  return row;
}

export async function notifyPartnerTeam(db: DB, partnerId: string, title: string, body: string | null, leadId: string | null, now = new Date()) {
  const [p] = await db.select({ managerId: partners.managerId, name: partners.name, company: partners.company }).from(partners).where(eq(partners.id, partnerId));
  const staff = await db.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.active, true), inArray(teamMembers.role, ["finance", "super_admin", "admin"])));
  await notify(db, [...staff.map((s) => s.id), p?.managerId ?? null], { type: "stage_alert", leadId, title: `${title} (${p?.company || p?.name || "partner"})`, body }, now);
}

export async function answerPartnerRequest(db: DB, a: Actor, id: string, status: "under_review" | "responded" | "resolved", response: string | null, now = new Date()) {
  if (!can(a, "partners.manage") && !can(a, "payments.manage")) throw new ActionError("Your role can't answer partners");
  const [r] = await db.select().from(partnerRequests).where(eq(partnerRequests.id, id));
  if (!r) throw new ActionError("Unknown request");
  const text = response?.trim().slice(0, 2000) || null;
  if (status === "responded" && !text) throw new ActionError("Write the reply");
  await db
    .update(partnerRequests)
    .set({ status, ...(text ? { response: text, respondedBy: a.id, respondedAt: now } : {}) })
    .where(eq(partnerRequests.id, id));
  await notify(db, await partnerLogins(db, r.partnerId), { type: "stage_alert", leadId: null, title: `Your request R-${r.ref}: ${PARTNER_REQUEST_LABEL[status].toLowerCase()}`, body: text?.slice(0, 140) ?? null }, now);
}
