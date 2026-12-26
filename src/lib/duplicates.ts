import { eq, inArray, or, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import {
  activities,
  appointments,
  applications,
  auditLog,
  automationRuns,
  duplicateDismissals,
  intakeEvents,
  leadDocuments,
  leads,
  notifications,
  partnerPayouts,
  payments,
  statuses,
  type Lead,
} from "../db/schema.ts";
import type { CrmSettings } from "./defaults.ts";
import { ActionError, getLeadFor } from "./leadActions.ts";
import { can, type Actor } from "./permissions.ts";

export type DuplicatePair = { a: Lead; b: Lead; reasons: string[] };

/**
 * Possible duplicates to review: same email, a number that appears on both, or the same name
 * with the same course or city. Phone duplicates are already merged at intake.
 */
export async function possibleDuplicates(db: DB, cfg: CrmSettings, limit = 200): Promise<DuplicatePair[]> {
  const sameName = cfg.duplicates?.flagSameName ?? true;
  const res = await db.execute(sql`
    select a.id as a_id, b.id as b_id,
      (a.email is not null and lower(a.email) = lower(b.email)) as same_email,
      (a.phone is not null and (a.phone = b.whatsapp or a.phone = b.parent_phone))
        or (b.phone is not null and (b.phone = a.whatsapp or b.phone = a.parent_phone)) as shared_number,
      (${sameName} and lower(a.name) = lower(b.name) and a.name not in ('Unknown', '')
        and (lower(coalesce(a.course, '-')) = lower(coalesce(b.course, '+')) or lower(coalesce(a.city, '-')) = lower(coalesce(b.city, '+')))) as same_name
    from leads a join leads b on a.id < b.id
    where (
      (a.email is not null and lower(a.email) = lower(b.email))
      or (a.phone is not null and (a.phone = b.whatsapp or a.phone = b.parent_phone))
      or (b.phone is not null and (b.phone = a.whatsapp or b.phone = a.parent_phone))
      or (${sameName} and lower(a.name) = lower(b.name) and a.name not in ('Unknown', '')
          and (lower(coalesce(a.course, '-')) = lower(coalesce(b.course, '+')) or lower(coalesce(a.city, '-')) = lower(coalesce(b.city, '+'))))
    )
    and not exists (select 1 from duplicate_dismissals d where (d.a_id = a.id and d.b_id = b.id) or (d.a_id = b.id and d.b_id = a.id))
    order by greatest(a.created_at, b.created_at) desc
    limit ${limit}`);
  const rows = (res as unknown as { rows: { a_id: string; b_id: string; same_email: boolean; shared_number: boolean; same_name: boolean }[] }).rows;
  if (!rows.length) return [];
  const ids = [...new Set(rows.flatMap((r) => [r.a_id, r.b_id]))];
  const byId = new Map((await db.select().from(leads).where(inArray(leads.id, ids))).map((l) => [l.id, l]));
  return rows
    .map((r) => ({
      a: byId.get(r.a_id)!,
      b: byId.get(r.b_id)!,
      reasons: [r.same_email && "Same email", r.shared_number && "Same number on both", r.same_name && "Same name and course or city"].filter(Boolean) as string[],
    }))
    .filter((p) => p.a && p.b);
}

const FILL = [
  "email",
  "whatsapp",
  "city",
  "state",
  "course",
  "university",
  "language",
  "qualification",
  "intake",
  "campaign",
  "adSet",
  "adName",
  "formName",
  "page",
  "campus",
  "parentName",
  "parentPhone",
  "parentRelation",
  "partnerId",
  "feeTotalPaise",
  "consent",
] as const;

/**
 * Folds `dropId` into `keepId`: blanks are filled from the other record, every history row moves over,
 * the further-along stage wins, and a snapshot of the removed record stays in the timeline and audit log.
 */
export async function mergeLeads(db: DB, me: Actor, keepId: string, dropId: string, now = new Date()) {
  if (!can(me, "leads.delete")) throw new ActionError("Your role can't merge leads");
  if (keepId === dropId) throw new ActionError("Pick two different leads");
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    const keep = await getLeadFor(tx, me, keepId);
    const drop = await getLeadFor(tx, me, dropId);
    const sts = new Map((await tx.select().from(statuses)).map((s) => [s.key, s]));
    const ks = sts.get(keep.statusKey);
    const ds = sts.get(drop.statusKey);

    const set: Record<string, unknown> = {};
    for (const k of FILL) {
      const kv = keep[k];
      const dv = drop[k];
      if ((kv === null || kv === undefined || kv === false || kv === "") && dv !== null && dv !== undefined && dv !== "") set[k] = dv;
    }
    if ((keep.name === "Unknown" || !keep.name) && drop.name) set.name = drop.name;
    // The other record's own number must not disappear.
    if (drop.phone && drop.phone !== keep.phone && !keep.whatsapp && !set.whatsapp) set.whatsapp = drop.phone;
    if (drop.phone && !keep.phone) set.phone = drop.phone;
    set.custom = { ...drop.custom, ...keep.custom };
    set.answers = { ...drop.answers, ...keep.answers };
    set.tracking = { ...drop.tracking, ...keep.tracking };
    set.enquiryCount = keep.enquiryCount + drop.enquiryCount;
    set.lastEnquiryAt = keep.lastEnquiryAt > drop.lastEnquiryAt ? keep.lastEnquiryAt : drop.lastEnquiryAt;
    if (drop.createdAt < keep.createdAt) set.createdAt = drop.createdAt;
    if (ds && ks && ds.kind === "pipeline" && (ks.kind !== "pipeline" || ds.sort > ks.sort)) {
      set.statusKey = drop.statusKey;
      set.stageChangedAt = now;
    }
    if (!keep.ownerId && drop.ownerId) set.ownerId = drop.ownerId;
    set.updatedAt = now;

    // Children first: unique keys (phone, document names, payout per student) must not clash.
    if (set.phone) await tx.update(leads).set({ phone: null }).where(eq(leads.id, drop.id));
    await tx.update(activities).set({ leadId: keep.id }).where(eq(activities.leadId, drop.id));
    await tx.update(payments).set({ leadId: keep.id }).where(eq(payments.leadId, drop.id));
    // One commission per student: keep a paid one, drop an unpaid copy; two paid ones both stay on record.
    const [kp] = await tx.select().from(partnerPayouts).where(eq(partnerPayouts.leadId, keep.id));
    const [dp] = await tx.select().from(partnerPayouts).where(eq(partnerPayouts.leadId, drop.id));
    if (dp && !kp) await tx.update(partnerPayouts).set({ leadId: keep.id }).where(eq(partnerPayouts.id, dp.id));
    else if (dp && kp) {
      if (dp.status !== "paid") await tx.delete(partnerPayouts).where(eq(partnerPayouts.id, dp.id));
      else if (kp.status !== "paid") {
        await tx.delete(partnerPayouts).where(eq(partnerPayouts.id, kp.id));
        await tx.update(partnerPayouts).set({ leadId: keep.id }).where(eq(partnerPayouts.id, dp.id));
      } else await tx.update(partnerPayouts).set({ leadId: null }).where(eq(partnerPayouts.id, dp.id));
    }
    await tx.update(notifications).set({ leadId: keep.id }).where(eq(notifications.leadId, drop.id));
    await tx.update(applications).set({ leadId: keep.id }).where(eq(applications.leadId, drop.id));
    await tx.update(appointments).set({ leadId: keep.id }).where(eq(appointments.leadId, drop.id));
    await tx.update(intakeEvents).set({ leadId: keep.id }).where(eq(intakeEvents.leadId, drop.id));
    const keepDocs = new Set((await tx.select({ name: leadDocuments.name }).from(leadDocuments).where(eq(leadDocuments.leadId, keep.id))).map((d) => d.name.toLowerCase()));
    for (const d of await tx.select().from(leadDocuments).where(eq(leadDocuments.leadId, drop.id))) {
      if (keepDocs.has(d.name.toLowerCase()) && !d.blobPath) await tx.delete(leadDocuments).where(eq(leadDocuments.id, d.id));
      else await tx.update(leadDocuments).set({ leadId: keep.id, name: keepDocs.has(d.name.toLowerCase()) ? `${d.name} (2)` : d.name }).where(eq(leadDocuments.id, d.id));
    }
    await tx.delete(automationRuns).where(eq(automationRuns.leadId, drop.id));
    await tx.delete(duplicateDismissals).where(or(eq(duplicateDismissals.aId, drop.id), eq(duplicateDismissals.bId, drop.id)));

    await tx.update(leads).set(set as Partial<Lead>).where(eq(leads.id, keep.id));
    const snapshot = Object.fromEntries(
      Object.entries(drop).filter(([k, v]) => v !== null && v !== "" && !["id", "custom", "answers", "tracking"].includes(k)).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]),
    );
    await tx.insert(activities).values({
      leadId: keep.id,
      actorId: me.id,
      type: "merged",
      body: `Merged with lead #${drop.ref} (${drop.name}${drop.phone ? `, ${drop.phone}` : ""})`,
      meta: { removed: snapshot },
      createdAt: now,
    });
    await tx.insert(auditLog).values({ actorId: me.id, action: "lead.merge", entity: "lead", entityId: keep.id, data: { removed: snapshot } });
    await tx.delete(leads).where(eq(leads.id, drop.id));
    return keep.id;
  });
}

export async function dismissDuplicate(db: DB, me: Actor, aId: string, bId: string) {
  if (!can(me, "leads.delete")) throw new ActionError("Your role can't review duplicates");
  await getLeadFor(db, me, aId);
  await getLeadFor(db, me, bId);
  const [x, y] = aId < bId ? [aId, bId] : [bId, aId];
  await db.insert(duplicateDismissals).values({ aId: x, bId: y, by: me.id }).onConflictDoNothing();
}
