import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import {
  campaignMessages,
  campaigns,
  contactOptouts,
  leads,
  rolePermissions,
  statuses,
  teamMembers,
  type AudienceFilters,
  type Campaign,
  type Channel,
} from "../db/schema.ts";
import { leadWhere } from "./server/leadQuery.ts";
import { ActionError } from "./leadActions.ts";
import { actorOf, can, type Actor } from "./permissions.ts";
import { normalizeEmail, normalizePhone } from "./phone.ts";
import { inQuietHours, renderText, UNSUBSCRIBE_LINE, type Vars } from "./outreachText.ts";
import { imageSrc } from "./outreachImage.ts";

/** Owners and admins approve templates; they and anyone given "outreach.send" make campaigns. */
export const canApproveTemplates = (a: Actor) => a.role === "super_admin" || a.role === "admin";
export const canSendCampaigns = (a: Actor) => canApproveTemplates(a) || can(a, "outreach.send");

export const AUDIENCE_VIEWS = {
  everything: "Every student",
  open: "Open (still being worked)",
  new: "New, never called",
  hot: "Hot students",
  applying: "Applying",
  admitted: "Admitted",
  lost: "Lost / not interested",
  untouched: "No activity in 3 days",
  repeat: "Enquired more than once",
} as const;

type Row = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  course: string | null;
  university: string | null;
  city: string | null;
  counsellor: string | null;
  junk: boolean;
};

export type Target = { leadId: string; address: string; name: string };
export type Skip = { leadId: string; address: string; name: string; reason: string };
export type Audience = { send: Target[]; skip: Skip[]; matched: number };

/** Where a channel's message goes for this student, or null if they have nowhere to receive it. */
export function addressFor(channel: Channel, l: Pick<Row, "email" | "phone" | "whatsapp">): string | null {
  if (channel === "email") return normalizeEmail(l.email);
  if (channel === "whatsapp") return normalizePhone(l.whatsapp ?? "") ?? normalizePhone(l.phone ?? "");
  return normalizePhone(l.phone ?? "");
}

export function varsOf(l: Pick<Row, "name" | "course" | "university" | "city" | "counsellor">): Vars {
  const full = l.name.trim();
  return { name: full.split(/\s+/)[0] ?? full, full_name: full, course: l.course, university: l.university, city: l.city, counsellor: l.counsellor };
}

const MAX_PICKED = 2000;

/** The students a campaign would reach, inside what the sender may see, and why the rest are left out. */
export async function buildAudience(db: DB, me: Actor, channel: Channel, f: AudienceFilters): Promise<Audience> {
  const view = f.view && f.view in AUDIENCE_VIEWS ? f.view : "everything";
  // "everything" is not a view leadWhere knows, so it adds no list rule (admitted students included).
  const where = await leadWhere(db, me, { stage: f.stage, source: f.source, owner: f.owner, course: f.course, tag: f.tag, from: f.from, to: f.to, view });
  const picked = (f.leadIds ?? []).filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, MAX_PICKED);
  if (f.leadIds && !picked.length) return { send: [], skip: [], matched: 0 };
  const rows: Row[] = await db
    .select({
      id: leads.id,
      name: leads.name,
      email: leads.email,
      phone: leads.phone,
      whatsapp: leads.whatsapp,
      course: leads.course,
      university: leads.university,
      city: leads.city,
      counsellor: teamMembers.name,
      junk: statuses.isJunk,
    })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .leftJoin(teamMembers, eq(teamMembers.id, leads.ownerId))
    .where(and(where, picked.length ? inArray(leads.id, picked) : undefined))
    .orderBy(asc(leads.createdAt));

  const blocked = new Set(
    (await db.select({ a: contactOptouts.address }).from(contactOptouts).where(inArray(contactOptouts.channel, [channel, "all"]))).map((r) => r.a),
  );
  const seen = new Set<string>();
  const send: Target[] = [];
  const skip: Skip[] = [];
  for (const r of rows) {
    const address = addressFor(channel, r);
    const base = { leadId: r.id, name: r.name, address: address ?? "" };
    if (!address) skip.push({ ...base, reason: channel === "email" ? "No email address" : "No mobile number" });
    else if (r.junk) skip.push({ ...base, reason: "Marked junk" });
    else if (blocked.has(address)) skip.push({ ...base, reason: "Opted out" });
    else if (seen.has(address)) skip.push({ ...base, reason: "Same address as another student" });
    else {
      seen.add(address);
      send.push({ leadId: r.id, address, name: r.name });
    }
  }
  return { send, skip, matched: rows.length };
}

export function skipSummary(skip: Skip[]): { reason: string; n: number }[] {
  const m = new Map<string, number>();
  for (const s of skip) m.set(s.reason, (m.get(s.reason) ?? 0) + 1);
  return [...m].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n);
}

/** Snapshots the audience into the campaign and starts sending (or leaves it scheduled). */
export async function startCampaign(db: DB, me: Actor, campaignId: string, now = new Date()) {
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).for("update");
    if (!c) throw new ActionError("Campaign not found");
    if (c.status !== "draft" && c.status !== "scheduled") throw new ActionError("This campaign has already started");
    const aud = await buildAudience(tx, me, c.channel, c.filters);
    if (!aud.send.length) throw new ActionError("Nobody in this audience can receive it");
    const rows = [
      ...aud.send.map((t) => ({ campaignId, leadId: t.leadId, address: t.address, status: "queued" as const })),
      ...aud.skip.map((s) => ({ campaignId, leadId: s.leadId, address: s.address, status: "skipped" as const, reason: s.reason })),
    ];
    for (let i = 0; i < rows.length; i += 500) await tx.insert(campaignMessages).values(rows.slice(i, i + 500)).onConflictDoNothing();
    await tx
      .update(campaigns)
      .set({ status: "sending", startedAt: now, total: aud.send.length, skipped: aud.skip.length, updatedAt: now })
      .where(eq(campaigns.id, campaignId));
    return { total: aud.send.length, skipped: aud.skip.length };
  });
}

export type Outgoing = { channel: Channel; to: string; subject: string | null; body: string; imageUrl: string | null; unsubscribeUrl: string | null };
export type SendResult = { ok: true; id: string } | { ok: false; error: string; retry: boolean };
export type Provider = { name: string; send(m: Outgoing): Promise<SendResult> };

/** Test mode: records the message as sent without contacting anyone. */
export const TEST_PROVIDER: Provider = { name: "test", send: async () => ({ ok: true, id: `test-${crypto.randomUUID()}` }) };

/** The real sender for a channel, once its account is connected. None yet: every campaign runs in test mode. */
export function providerFor(channel: Channel): Provider | null {
  void channel;
  return null;
}

export function appUrl() {
  return (process.env.NEXT_PUBLIC_APP_URL || "https://crm.successmentorix.com").replace(/\/$/, "");
}

const BATCH_LOCK = 7_340_112;
const MAX_ATTEMPTS = 3;

async function actorFor(db: DB, memberId: string | null): Promise<Actor | null> {
  if (!memberId) return null;
  const [r] = await db
    .select({ m: teamMembers, perms: rolePermissions.permissions })
    .from(teamMembers)
    .leftJoin(rolePermissions, eq(rolePermissions.role, teamMembers.role))
    .where(eq(teamMembers.id, memberId));
  return r ? actorOf(r.m, r.perms) : null;
}

/**
 * Runs from the tick (and right after "Send now"): starts scheduled campaigns that are due,
 * then sends up to `limit` queued messages. One run at a time; a second run waits its turn next tick.
 */
export async function sendBatch(db: DB, now = new Date(), limit = 200, provider?: (c: Campaign) => Provider) {
  const due = await db.select().from(campaigns).where(and(eq(campaigns.status, "scheduled"), sql`${campaigns.scheduledAt} <= ${now}`));
  for (const c of due) {
    const by = await actorFor(db, c.createdById);
    try {
      if (!by || !canSendCampaigns(by)) throw new ActionError("The person who scheduled it can no longer send campaigns");
      await startCampaign(db, by, c.id, now);
    } catch (e) {
      await db.update(campaigns).set({ status: "paused", updatedAt: now }).where(eq(campaigns.id, c.id));
      console.error("[outreach] could not start", c.id, e instanceof Error ? e.message : e);
    }
  }

  let sent = 0;
  let failed = 0;
  await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as DB;
    const lock = (await tx.execute(sql`select pg_try_advisory_xact_lock(${BATCH_LOCK}) as ok`)) as unknown as { rows: { ok: boolean }[] };
    if (!lock.rows[0]?.ok) return;
    const live = await tx.select().from(campaigns).where(eq(campaigns.status, "sending")).orderBy(asc(campaigns.startedAt));
    for (const c of live) {
      if (sent + failed >= limit) break;
      if (inQuietHours(c.channel, now)) continue;
      const p = provider?.(c) ?? (c.testMode ? TEST_PROVIDER : providerFor(c.channel));
      if (!p) continue;
      const img = imageSrc(c.imagePath);
      const imageUrl = img ? `${appUrl()}${img}` : null;
      const queue = await tx
        .select({ m: campaignMessages, l: leads, counsellor: teamMembers.name })
        .from(campaignMessages)
        .leftJoin(leads, eq(leads.id, campaignMessages.leadId))
        .leftJoin(teamMembers, eq(teamMembers.id, leads.ownerId))
        .where(and(eq(campaignMessages.campaignId, c.id), eq(campaignMessages.status, "queued")))
        .orderBy(asc(campaignMessages.createdAt))
        .limit(limit - sent - failed);
      for (const { m, l, counsellor } of queue) {
        if (!l) {
          await tx.update(campaignMessages).set({ status: "skipped", reason: "Student was deleted" }).where(eq(campaignMessages.id, m.id));
          continue;
        }
        const vars = varsOf({ ...l, counsellor });
        const unsubscribeUrl = c.channel === "email" ? `${appUrl()}/unsubscribe/${m.id}` : null;
        let body = renderText(c.body, vars);
        if (unsubscribeUrl) body = `${body}\n\n—\n${UNSUBSCRIBE_LINE} ${unsubscribeUrl}`;
        const r = await p.send({ channel: c.channel, to: m.address, subject: c.subject ? renderText(c.subject, vars) : null, body, imageUrl, unsubscribeUrl });
        if (r.ok) {
          sent++;
          await tx.update(campaignMessages).set({ status: "sent", providerId: r.id, sentAt: now, attempts: m.attempts + 1, reason: null }).where(eq(campaignMessages.id, m.id));
        } else {
          const giveUp = !r.retry || m.attempts + 1 >= MAX_ATTEMPTS;
          if (giveUp) failed++;
          await tx
            .update(campaignMessages)
            .set({ status: giveUp ? "failed" : "queued", reason: r.error.slice(0, 300), attempts: m.attempts + 1 })
            .where(eq(campaignMessages.id, m.id));
        }
      }
      const [left] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(campaignMessages)
        .where(and(eq(campaignMessages.campaignId, c.id), eq(campaignMessages.status, "queued")));
      if (!left.n) await tx.update(campaigns).set({ status: "done", finishedAt: now, updatedAt: now }).where(eq(campaigns.id, c.id));
    }
  });
  return { sent, failed };
}

export type CampaignStats = Record<"queued" | "sent" | "delivered" | "opened" | "clicked" | "replied" | "failed" | "skipped", number>;

/** Counts per status. "Sent" includes everything that went out; delivered includes opened and later. */
export async function campaignStats(db: DB, ids: string[]): Promise<Map<string, CampaignStats>> {
  const out = new Map<string, CampaignStats>();
  if (!ids.length) return out;
  const rows = await db
    .select({
      id: campaignMessages.campaignId,
      queued: sql<number>`count(*) filter (where ${campaignMessages.status} = 'queued')::int`,
      sent: sql<number>`count(*) filter (where ${campaignMessages.sentAt} is not null)::int`,
      delivered: sql<number>`count(*) filter (where ${campaignMessages.deliveredAt} is not null or ${campaignMessages.openedAt} is not null)::int`,
      opened: sql<number>`count(*) filter (where ${campaignMessages.openedAt} is not null)::int`,
      clicked: sql<number>`count(*) filter (where ${campaignMessages.clickedAt} is not null)::int`,
      replied: sql<number>`count(*) filter (where ${campaignMessages.repliedAt} is not null)::int`,
      failed: sql<number>`count(*) filter (where ${campaignMessages.status} = 'failed')::int`,
      skipped: sql<number>`count(*) filter (where ${campaignMessages.status} = 'skipped')::int`,
    })
    .from(campaignMessages)
    .where(inArray(campaignMessages.campaignId, ids))
    .groupBy(campaignMessages.campaignId);
  for (const r of rows) {
    const { id, ...s } = r;
    out.set(id, s);
  }
  return out;
}

/** Stops campaign messages to an address. Idempotent. */
export async function optOut(db: DB, o: { channel: Channel | "all"; address: string; leadId?: string | null; reason: string; byId?: string | null }) {
  const address = o.channel === "email" ? normalizeEmail(o.address) : normalizePhone(o.address) ?? normalizeEmail(o.address);
  if (!address) throw new ActionError("Enter a valid email address or 10-digit mobile number");
  await db
    .insert(contactOptouts)
    .values({ channel: o.channel, address, leadId: o.leadId ?? null, reason: o.reason.slice(0, 200), createdById: o.byId ?? null })
    .onConflictDoNothing();
  // Anything still waiting to go to this address is skipped.
  await db
    .update(campaignMessages)
    .set({ status: "skipped", reason: "Opted out" })
    .where(
      and(
        eq(campaignMessages.address, address),
        eq(campaignMessages.status, "queued"),
        o.channel === "all" ? undefined : sql`${campaignMessages.campaignId} in (select id from ${campaigns} where channel = ${o.channel})`,
      ),
    );
  return address;
}
