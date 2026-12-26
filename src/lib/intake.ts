import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "../db/index.ts";
import { activities, intakeEvents, leads, statuses, teamMembers, type Lead, type LeadSource } from "../db/schema.ts";
import { fireEvent } from "./automations.ts";
import { assignLead, takeAssignLock } from "./assign.ts";
import type { CrmSettings } from "./defaults.ts";
import { normalizeEmail, normalizePhone } from "./phone.ts";
import { notify } from "./notify.ts";
import { nextShiftStart } from "./time.ts";

const str = (max: number) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max))
    .optional()
    .nullable();

/** What any source (website, Meta sync, import, manual) sends. Extra keys are ignored. */
export const leadInput = z.object({
  name: str(120),
  phone: str(40),
  email: str(200),
  city: str(80),
  state: str(80),
  course: str(120),
  university: str(120),
  language: str(40),
  whatsapp: str(40),
  qualification: str(120),
  intake: str(60),
  campaign: str(200),
  adSet: str(200),
  adName: str(200),
  formName: str(200),
  page: str(300),
  externalId: str(120),
  notes: str(2000),
  sourceDetail: str(120),
  consent: z.boolean().optional(),
  campus: str(80),
  parentName: str(120),
  parentPhone: str(40),
  parentRelation: str(40),
  /** Answers to admin-defined custom fields, by key; unknown keys are dropped. */
  custom: z.record(z.string(), z.string().max(300)).optional(),
  tracking: z.record(z.string(), z.string().max(500)).optional(),
  answers: z.record(z.string(), z.string().max(1000)).optional(),
});
export type LeadInput = z.input<typeof leadInput>;

export type IntakeResult =
  | { result: "created"; leadId: string; ref: number; ownerId: string | null }
  | { result: "repeat"; leadId: string; ref: number; ownerId: string | null }
  | { result: "already_received"; leadId: string | null }
  | { result: "rejected"; error: string };

const FILLABLE = ["email", "city", "state", "course", "university", "language", "qualification", "intake", "campaign", "adSet", "adName", "formName", "page", "campus", "parentName", "parentRelation"] as const;

/** Only custom fields that exist in Settings are kept. */
function customOf(v: { custom?: Record<string, string> }, cfg: CrmSettings) {
  const keys = new Set(cfg.customFields.map((c) => c.key));
  return Object.fromEntries(Object.entries(v.custom ?? {}).filter(([k, x]) => keys.has(k) && x.trim()).map(([k, x]) => [k, x.trim()]));
}

/**
 * Saves a lead from any source, once. A phone (or, with no phone, an email) seen before
 * is a repeat enquiry: it joins the existing lead and its owner is told, instead of a second lead.
 */
export async function intakeLead(
  db: DB,
  raw: unknown,
  ctx: {
    source: LeadSource;
    cfg: CrmSettings;
    now?: Date;
    idempotencyKey?: string | null;
    actorId?: string | null;
    /** Imports can give a lead to a named person instead of the next in turn. */
    ownerId?: string | null;
    statusKey?: string | null;
    /** false: the lead waits for a manager. */
    autoAssign?: boolean;
    /** The admission partner who brought the student. */
    partnerId?: string | null;
  },
): Promise<IntakeResult> {
  const parsed = leadInput.safeParse(raw);
  if (!parsed.success) return { result: "rejected", error: "Invalid fields" };
  const v = parsed.data;
  const phone = normalizePhone(v.phone);
  const email = normalizeEmail(v.email);
  if (!phone && !email) return { result: "rejected", error: "A valid mobile number or email is needed" };
  const now = ctx.now ?? new Date();
  const name = v.name || "Unknown";

  const out = await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    await takeAssignLock(tx);

    if (ctx.idempotencyKey) {
      const ins = await tx
        .insert(intakeEvents)
        .values({ source: ctx.source, idempotencyKey: ctx.idempotencyKey.slice(0, 200), result: "pending", createdAt: now })
        .onConflictDoNothing()
        .returning({ id: intakeEvents.id });
      if (ins.length === 0) {
        const [prev] = await tx
          .select({ leadId: intakeEvents.leadId })
          .from(intakeEvents)
          .where(and(eq(intakeEvents.source, ctx.source), eq(intakeEvents.idempotencyKey, ctx.idempotencyKey.slice(0, 200))));
        return { result: "already_received" as const, leadId: prev?.leadId ?? null };
      }
    }

    const existing = await findExisting(tx, phone, email, ctx.cfg.duplicates?.mergeOnEmail ?? false);
    let out: IntakeResult;
    if (existing) out = await repeatEnquiry(tx, existing, v, ctx, now);
    else out = await createLead(tx, { ...v, name, phone, email, phoneRaw: phone ? null : v.phone ?? null }, ctx, now);

    if (ctx.idempotencyKey && (out.result === "created" || out.result === "repeat")) {
      await tx
        .update(intakeEvents)
        .set({ leadId: out.leadId, result: out.result })
        .where(and(eq(intakeEvents.source, ctx.source), eq(intakeEvents.idempotencyKey, ctx.idempotencyKey.slice(0, 200))));
    }
    return out;
  });
  if (out.result === "created") {
    await fireEvent(db, "lead_created", out.leadId, { cfg: ctx.cfg, now });
    if (out.ownerId) await fireEvent(db, "lead_assigned", out.leadId, { cfg: ctx.cfg, now });
  }
  return out;
}

async function findExisting(tx: DB, phone: string | null, email: string | null, mergeOnEmail: boolean): Promise<Lead | undefined> {
  if (phone) {
    const [l] = await tx.select().from(leads).where(eq(leads.phone, phone)).limit(1);
    if (l) return l;
    // By default a different phone is a different person, even with the same email (it shows under Duplicates to review).
    if (!mergeOnEmail || !email) return undefined;
    const [byEmail] = await tx.select().from(leads).where(sql`lower(${leads.email}) = ${email}`).orderBy(leads.createdAt).limit(1);
    return byEmail;
  }
  if (email) {
    const [l] = await tx
      .select()
      .from(leads)
      .where(and(isNull(leads.phone), sql`lower(${leads.email}) = ${email}`))
      .limit(1);
    return l;
  }
  return undefined;
}

async function createLead(
  tx: DB,
  v: z.output<typeof leadInput> & { name: string; phone: string | null; email: string | null; phoneRaw: string | null },
  ctx: Parameters<typeof intakeLead>[2],
  now: Date,
): Promise<IntakeResult> {
  const [lead] = await tx
    .insert(leads)
    .values({
      name: v.name,
      phone: v.phone,
      phoneRaw: v.phoneRaw,
      email: v.email,
      city: v.city || null,
      state: v.state || null,
      course: v.course || null,
      university: v.university || null,
      language: v.language || null,
      whatsapp: normalizePhone(v.whatsapp) && normalizePhone(v.whatsapp) !== v.phone ? normalizePhone(v.whatsapp) : null,
      qualification: v.qualification || null,
      intake: v.intake || null,
      campus: v.campus || null,
      parentName: v.parentName || null,
      parentPhone: normalizePhone(v.parentPhone),
      parentRelation: v.parentRelation || null,
      custom: customOf(v, ctx.cfg),
      source: ctx.source,
      campaign: v.campaign || null,
      adSet: v.adSet || null,
      adName: v.adName || null,
      formName: v.formName || null,
      page: v.page || null,
      externalId: v.externalId || null,
      consent: v.consent ?? false,
      partnerId: ctx.partnerId ?? null,
      sourceDetail: v.sourceDetail || null,
      tracking: v.tracking ?? {},
      answers: v.answers ?? {},
      statusKey: ctx.statusKey || "new_enquiry",
      stageChangedAt: now,
      nextFollowUpAt: now,
      lastEnquiryAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  await tx.insert(activities).values({
    leadId: lead.id,
    actorId: ctx.actorId ?? null,
    type: "created",
    body: sourceLine(ctx.source, v.campaign, v.adName, v.page),
    meta: { source: ctx.source },
    createdAt: now,
  });
  if (v.notes) {
    await tx.insert(activities).values({ leadId: lead.id, actorId: ctx.actorId ?? null, type: "note", body: v.notes, createdAt: now });
  }

  let ownerId: string | null = null;
  if (ctx.ownerId) {
    const [m] = await tx.select().from(teamMembers).where(and(eq(teamMembers.id, ctx.ownerId), eq(teamMembers.active, true), ne(teamMembers.role, "partner")));
    if (m) {
      const stillNew = lead.statusKey === "new_enquiry";
      await tx
        .update(leads)
        .set({ ownerId: m.id, assignedAt: now, nextFollowUpAt: nextShiftStart(m, now), ...(stillNew ? { statusKey: "assigned" } : {}) })
        .where(eq(leads.id, lead.id));
      await tx.insert(activities).values({ leadId: lead.id, actorId: ctx.actorId ?? null, type: "assigned", body: `Given to ${m.name}`, meta: { to: m.id }, createdAt: now });
      await startCallClock(tx, lead.id, m, ctx.cfg, now);
      ownerId = m.id;
    }
  }
  if (!ownerId) {
    const [st] = await tx.select().from(statuses).where(eq(statuses.key, lead.statusKey));
    if (!st?.isClosed && ctx.autoAssign !== false) ownerId = (await assignLead(tx, lead, ctx.cfg, now, { actorId: null }))?.id ?? null;
  }
  return { result: "created", leadId: lead.id, ref: lead.ref, ownerId };
}

async function repeatEnquiry(
  tx: DB,
  lead: Lead,
  v: z.output<typeof leadInput>,
  ctx: Parameters<typeof intakeLead>[2],
  now: Date,
): Promise<IntakeResult> {
  const fill: Partial<Lead> = {};
  for (const k of FILLABLE) {
    const nv = k === "email" ? normalizeEmail(v.email) : v[k];
    if (nv && !lead[k]) (fill as Record<string, unknown>)[k] = nv;
  }
  if ((!lead.name || lead.name === "Unknown") && v.name) fill.name = v.name;
  if (ctx.partnerId && !lead.partnerId) fill.partnerId = ctx.partnerId;
  const pp = normalizePhone(v.parentPhone);
  if (pp && !lead.parentPhone) fill.parentPhone = pp;
  const custom = customOf(v, ctx.cfg);
  if (Object.keys(custom).some((k) => !lead.custom?.[k])) fill.custom = { ...custom, ...lead.custom };
  // Matched on email with a new number: keep the new number as their WhatsApp so it isn't lost.
  const newPhone = normalizePhone(v.phone);
  if (newPhone && newPhone !== lead.phone && !lead.whatsapp) fill.whatsapp = newPhone;

  const [st] = await tx.select().from(statuses).where(eq(statuses.key, lead.statusKey));
  const reopen = !!st?.isClosed && !st.isAdmitted && ctx.cfg.reEnquiry.reopenClosed;
  // Asked about something different this time (another university, course or session): the saved
  // details stay as the counsellor set them, and the new interest is written on the timeline.
  const changed = (["course", "university", "intake"] as const).filter((k) => v[k] && lead[k] && v[k]!.trim().toLowerCase() !== lead[k]!.trim().toLowerCase());
  const nowAsking = changed.length ? ` Now asking about ${changed.map((k) => v[k]).join(", ")} (saved: ${changed.map((k) => lead[k]).join(", ")}).` : "";

  const [owner] = lead.ownerId
    ? await tx.select().from(teamMembers).where(eq(teamMembers.id, lead.ownerId))
    : [undefined];
  const ownerOk = !!owner?.active;
  const callAt = ownerOk ? nextShiftStart(owner!, now) : now;

  const [updated] = await tx
    .update(leads)
    .set({
      ...fill,
      enquiryCount: sql`${leads.enquiryCount} + 1`,
      lastEnquiryAt: now,
      updatedAt: now,
      ...(reopen ? { statusKey: ownerOk ? "assigned" : "new_enquiry", attempts: 0, stageChangedAt: now, closeReason: null } : {}),
      ...(!st?.isClosed || reopen
        ? { nextFollowUpAt: lead.nextFollowUpAt && lead.nextFollowUpAt < callAt ? lead.nextFollowUpAt : callAt }
        : {}),
    })
    .where(eq(leads.id, lead.id))
    .returning();

  await tx.insert(activities).values({
    leadId: lead.id,
    actorId: ctx.actorId ?? null,
    type: "re_enquiry",
    body: `Enquired again: ${sourceLine(ctx.source, v.campaign, v.adName, v.page)}${reopen ? `. Reopened from "${st?.label}".` : ""}${nowAsking}`,
    meta: {
      source: ctx.source,
      campaign: v.campaign,
      reopened: reopen,
      enquiry: updated.enquiryCount,
      ...(changed.length ? { asked: Object.fromEntries(changed.map((k) => [k, v[k]])) } : {}),
    },
    createdAt: now,
  });
  if (v.notes) {
    await tx.insert(activities).values({ leadId: lead.id, actorId: ctx.actorId ?? null, type: "note", body: v.notes, createdAt: now });
  }

  if (ownerOk) {
    await notify(tx, [owner!.id], {
      type: "re_enquiry",
      leadId: lead.id,
      title: `${lead.name} enquired again`,
      // No source here: where leads come from is for the owner only.
      body: reopen ? `Reopened from ${st?.label}` : changed.length ? `Now asking about ${changed.map((k) => v[k]).join(", ")}` : lead.course || null,
    }, now);
  }
  let ownerId = lead.ownerId;
  if (!ownerOk && (!st?.isClosed || reopen)) {
    ownerId = (await assignLead(tx, updated, ctx.cfg, now, { reason: "enquired again; previous owner unavailable" }))?.id ?? null;
  }
  return { result: "repeat", leadId: lead.id, ref: lead.ref, ownerId };
}

export { SOURCE_LABEL } from "./sources.ts";
import { SOURCE_LABEL } from "./sources.ts";
import { startCallClock } from "./callClock.ts";

export function sourceLabel(s: LeadSource) {
  return SOURCE_LABEL[s];
}

function sourceLine(source: LeadSource, campaign?: string | null, ad?: string | null, page?: string | null) {
  return [SOURCE_LABEL[source], campaign, ad, page].filter(Boolean).join(", ");
}
