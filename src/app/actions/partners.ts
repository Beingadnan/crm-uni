"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { activities, leads, partnerPayouts, partnerRequests, partners, payments, teamMembers } from "@/db/schema";
import { answerPartnerRequest, createPartnerRequest, decideCommission, notifyPartnerTeam, PAYMENT_METHODS, recordPartnerPayment } from "@/lib/commission";
import { notify } from "@/lib/notify";
import { intakeLead } from "@/lib/intake";
import { refreshCommission } from "@/lib/partners";
import { fireEvent } from "@/lib/automations";
import { ActionError, getLeadFor } from "@/lib/leadActions";
import { can } from "@/lib/permissions";
import { normalizeEmail, normalizePhone } from "@/lib/phone";
import { requireMember } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";
import { audit, run, str, type ActionState } from "./common";

const uuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

/** "12,500" or "12500.50" rupees → paise. Empty → null. */
function rupeesToPaise(v: string): number | null {
  const n = Number(v.replace(/[,₹\s]/g, ""));
  if (!v.trim()) return null;
  if (!Number.isFinite(n) || n < 0 || n > 1e8) throw new ActionError("Check the amount");
  return Math.round(n * 100);
}

const partnerSchema = z.object({
  name: z.string().min(1, "Name is needed").max(120),
  company: z.string().max(160),
  city: z.string().max(80),
  kind: z.string().max(80),
  status: z.enum(["prospect", "agreement_sent", "active", "inactive"]),
  commissionType: z.enum(["flat", "percent"]),
  joinedAt: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/),
  notes: z.string().max(4000),
});

export async function savePartnerAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (!can(me, "partners.manage")) throw new ActionError("Your role can't edit partners");
    const v = partnerSchema.safeParse(Object.fromEntries(Object.keys(partnerSchema.shape).map((k) => [k, str(f, k)])));
    if (!v.success) throw new ActionError(v.error.issues[0]?.message ?? "Check the fields");
    const phoneRaw = str(f, "phone");
    const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
    if (phoneRaw && !phone) throw new ActionError("That mobile number doesn't look right");
    const emailRaw = str(f, "email");
    const email = emailRaw ? normalizeEmail(emailRaw) : null;
    if (emailRaw && !email) throw new ActionError("That email doesn't look right");
    // Flat: rupees per admission. Percent: 12.5 → 1250 basis points.
    const cv = str(f, "commissionValue");
    let commissionValue = 0;
    if (cv) {
      if (v.data.commissionType === "flat") commissionValue = rupeesToPaise(cv) ?? 0;
      else {
        const pct = Number(cv);
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw new ActionError("Commission % must be between 0 and 100");
        commissionValue = Math.round(pct * 100);
      }
    }
    const managerId = str(f, "managerId");
    const data = {
      name: v.data.name,
      company: v.data.company || null,
      city: v.data.city || null,
      kind: v.data.kind || null,
      status: v.data.status,
      commissionType: v.data.commissionType,
      commissionValue,
      joinedAt: v.data.joinedAt || null,
      notes: v.data.notes || null,
      phone,
      email,
      managerId: uuid(managerId) ? managerId : null,
      updatedAt: new Date(),
    };
    const id = str(f, "id");
    if (id) {
      if (!uuid(id)) throw new ActionError("Unknown partner");
      const [row] = await db.update(partners).set(data).where(eq(partners.id, id)).returning({ id: partners.id });
      if (!row) throw new ActionError("Unknown partner");
      await audit(db, me, "partner.update", "partner", id, { status: data.status, commission: `${data.commissionType}:${commissionValue}` });
    } else {
      const [row] = await db.insert(partners).values({ ...data, source: "manual" }).returning({ id: partners.id });
      await audit(db, me, "partner.create", "partner", row.id, { name: data.name });
    }
    revalidatePath("/partners");
    return id ? "Partner saved" : "Partner added";
  });
}

/** Gives a partner a sign-in that only shows their own students. */
export async function partnerLoginAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (!can(me, "partners.manage") || !can(me, "team.manage")) throw new ActionError("Your role can't give partner logins");
    const partnerId = str(f, "partnerId");
    const [p] = uuid(partnerId) ? await db.select().from(partners).where(eq(partners.id, partnerId)) : [];
    if (!p) throw new ActionError("Unknown partner");
    const email = normalizeEmail(str(f, "email"));
    if (!email) throw new ActionError("Enter the email they will sign in with");
    const [taken] = await db.select().from(teamMembers).where(sql`lower(${teamMembers.email}) = ${email}`);
    if (taken && !(taken.role === "partner" && taken.partnerId === p.id)) throw new ActionError("That email already signs in to the CRM");
    if (taken) {
      const active = str(f, "active") !== "off";
      await db.update(teamMembers).set({ active }).where(eq(teamMembers.id, taken.id));
      await audit(db, me, active ? "partner.login_on" : "partner.login_off", "team_member", taken.id, { partner: p.id });
      revalidatePath(`/partners/${p.id}`);
      return active ? "Login turned on" : "Login turned off";
    }
    const [row] = await db
      .insert(teamMembers)
      .values({ name: p.company || p.name, email, role: "partner", partnerId: p.id, receivesLeads: false, dailyCap: 0 })
      .returning({ id: teamMembers.id });
    await audit(db, me, "partner.login_create", "team_member", row.id, { partner: p.id, email });
    revalidatePath(`/partners/${p.id}`);
    return "Login created. They sign in with Google or a password using this email.";
  });
}

/** Approve, hold, reject or cancel a commission; changing the amount needs a reason. */
export async function payoutAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const id = str(f, "id");
    const to = z.enum(["approved", "cancelled", "pending", "on_hold", "rejected"]).safeParse(str(f, "to"));
    if (!uuid(id) || !to.success) throw new ActionError("Unknown commission");
    const o = await decideCommission(db, me, id, to.data, { amountPaise: str(f, "amount") ? rupeesToPaise(str(f, "amount")) : null, reason: str(f, "reason") || null });
    await audit(db, me, `payout.${to.data}`, "partner_payout", id, { amountPaise: o.amountPaise, reason: str(f, "reason") || null });
    revalidatePath(`/partners/${o.partnerId}`);
    revalidatePath("/partners");
    return { approved: "Approved", cancelled: "Cancelled", pending: "Back to waiting", on_hold: "Put on hold", rejected: "Rejected" }[to.data];
  });
}

/** Record money sent to a partner (all or part), or a failed attempt. */
export async function partnerPaymentAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const id = str(f, "payoutId");
    if (!uuid(id)) throw new ActionError("Unknown commission");
    const status = str(f, "status") === "failed" ? "failed" : "paid";
    const method = (PAYMENT_METHODS as readonly string[]).includes(str(f, "method")) ? str(f, "method") : null;
    const r = await recordPartnerPayment(db, me, { payoutId: id, amountPaise: rupeesToPaise(str(f, "amount")) ?? 0, method, reference: str(f, "reference"), paidOn: str(f, "paidOn"), status, note: str(f, "note") || null });
    await audit(db, me, status === "paid" ? "partner_payment.paid" : "partner_payment.failed", "partner_payout", id, { amountPaise: r.row.amountPaise, reference: r.row.reference });
    revalidatePath(`/partners/${r.row.partnerId}`);
    revalidatePath("/partners");
    return status === "failed" ? "Failed payment noted; the amount is still due" : r.fullyPaid ? "Paid in full" : "Part payment saved";
  });
}

export async function partnerRequestAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember({ partner: true });
  return run(async () => {
    const lead = str(f, "leadId");
    const r = await createPartnerRequest(db, me, { kind: str(f, "kind"), note: str(f, "note"), leadId: uuid(lead) ? lead : null });
    revalidatePath("/partner");
    return `Request R-${r.ref} sent. We will reply here.`;
  });
}

export async function answerPartnerRequestAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    const id = str(f, "id");
    const st = z.enum(["under_review", "responded", "resolved"]).safeParse(str(f, "status"));
    if (!uuid(id) || !st.success) throw new ActionError("Unknown request");
    await answerPartnerRequest(db, me, id, st.data, str(f, "response") || null);
    await audit(db, me, `partner_request.${st.data}`, "partner_request", id, {});
    revalidatePath("/partners");
    return "Saved";
  });
}

/** A fee the student paid, plus the agreed total fee for the course. */
export async function paymentAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (!can(me, "payments.manage")) throw new ActionError("Only finance can record fees");
    const lead = await getLeadFor(db, me, str(f, "leadId"));
    const total = str(f, "feeTotal");
    if (total) {
      await db.update(leads).set({ feeTotalPaise: rupeesToPaise(total), updatedAt: new Date() }).where(eq(leads.id, lead.id));
    }
    const amount = rupeesToPaise(str(f, "amount"));
    if (amount) {
      const type = z.enum(["application", "initial", "final", "re_registration", "other"]).safeParse(str(f, "type"));
      const paidOn = str(f, "paidOn");
      if (!type.success || !/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) throw new ActionError("Pick the type and date");
      await db.insert(payments).values({
        leadId: lead.id,
        type: type.data,
        amountPaise: amount,
        paidOn,
        reference: str(f, "reference").slice(0, 120) || null,
        recordedBy: me.id,
      });
      await audit(db, me, "payment.add", "lead", lead.id, { type: type.data, amountPaise: amount });
      await db.insert(activities).values({ leadId: lead.id, actorId: me.id, type: "payment", body: `Fee received: ₹${(amount / 100).toLocaleString("en-IN")} (${type.data.replace("_", "-")})`, createdAt: new Date() });
      if (lead.ownerId && lead.ownerId !== me.id) await notify(db, [lead.ownerId], { type: "payment", leadId: lead.id, title: `${lead.name} paid ₹${(amount / 100).toLocaleString("en-IN")}` });
    } else if (!total) throw new ActionError("Enter an amount");
    await refreshCommission(db, lead.id);
    if (amount) await fireEvent(db, "payment_recorded", lead.id);
    revalidatePath(`/leads/${lead.id}`);
    return amount ? "Payment saved" : "Fee saved";
  });
}

export async function setLeadPartnerAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (!can(me, "leads.edit") || !can(me, "partners.view")) throw new ActionError("Your role can't change this");
    const lead = await getLeadFor(db, me, str(f, "leadId"));
    const pid = str(f, "partnerId");
    if (pid && !uuid(pid)) throw new ActionError("Unknown partner");
    if (pid) {
      const [p] = await db.select({ id: partners.id }).from(partners).where(eq(partners.id, pid));
      if (!p) throw new ActionError("Unknown partner");
    }
    await db.update(leads).set({ partnerId: pid || null, updatedAt: new Date() }).where(eq(leads.id, lead.id));
    await audit(db, me, "lead.partner", "lead", lead.id, { from: lead.partnerId, to: pid || null });
    revalidatePath(`/leads/${lead.id}`);
    return pid ? "Partner linked" : "Partner removed";
  });
}

/** A partner adds a student from their portal. It goes into the normal distribution. */
export async function partnerAddStudentAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember({ partner: true });
  return run(async () => {
    if (me.role !== "partner" || !me.partnerId) throw new ActionError("Only partner logins add students here");
    const [p] = await db.select().from(partners).where(and(eq(partners.id, me.partnerId), eq(partners.status, "active")));
    if (!p) throw new ActionError("Your partner account isn't active yet. Contact Success Mentorix.");
    const r = await intakeLead(
      db,
      {
        name: str(f, "name"),
        phone: str(f, "phone"),
        email: str(f, "email"),
        city: str(f, "city"),
        state: str(f, "state"),
        course: str(f, "course"),
        university: str(f, "university"),
        qualification: str(f, "qualification"),
        notes: str(f, "notes"),
        sourceDetail: p.company || p.name,
        consent: str(f, "consent") === "on",
      },
      { source: "partner", cfg: await getSettings(db), partnerId: p.id },
    );
    if (r.result === "rejected") throw new ActionError(r.error);
    revalidatePath("/partner");
    // Never tell one partner about another partner's or our own student.
    if (r.result === "created") return `Student added, reference S-${r.ref}. A counsellor will call them soon.`;
    // A possible duplicate goes to our team for review instead of a second record.
    const req = await db.insert(partnerRequests).values({ partnerId: p.id, leadId: r.leadId, kind: "Referral issue", note: `Possible duplicate referral: ${str(f, "name").slice(0, 120)}. Needs a check of who referred this student first.` }).returning({ ref: partnerRequests.ref });
    await notifyPartnerTeam(db, p.id, "Possible duplicate referral", str(f, "name").slice(0, 120), r.leadId, new Date());
    return `This student may already be registered with us. Your referral was sent for checking (request R-${req[0].ref}).`;
  });
}
