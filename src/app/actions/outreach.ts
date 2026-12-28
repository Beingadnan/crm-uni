"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { campaigns, channelEnum, contactOptouts, messageTemplates, type AudienceFilters, type Channel } from "@/db/schema";
import { fromLocalInput } from "@/lib/format";
import { ActionError } from "@/lib/leadActions";
import {
  AUDIENCE_VIEWS,
  buildAudience,
  canApproveTemplates,
  canSendCampaigns,
  optOut,
  providerFor,
  sendBatch,
  skipSummary,
  startCampaign,
} from "@/lib/outreach";
import { BIG_SEND, LIMITS, unknownVars } from "@/lib/outreachText";
import { channelTakesImage, IMAGE_PATH } from "@/lib/outreachImage";
import { can, type Actor } from "@/lib/permissions";
import { requireMember } from "@/lib/server/session";
import { getDb } from "@/db";
import { audit, run, str, type ActionState } from "./common";

const isUuid = (v: string) => z.uuid().safeParse(v).success;
const asChannel = (v: string): Channel => {
  if (!(channelEnum.enumValues as readonly string[]).includes(v)) throw new ActionError("Pick a channel");
  return v as Channel;
};

async function sender() {
  const r = await requireMember();
  if (!canSendCampaigns(r.me)) throw new ActionError("Your role can't make campaigns");
  return r;
}

function refresh() {
  revalidatePath("/outreach");
  revalidatePath("/outreach/templates");
}

/* ---------- Templates ---------- */

export async function saveTemplateAction(_: ActionState, f: FormData): Promise<ActionState> {
  let savedId = "";
  const res = await run(async () => {
    const { me, db } = await sender();
    const id = str(f, "id");
    const channel = asChannel(str(f, "channel"));
    const name = str(f, "name").slice(0, LIMITS.name);
    const subject = channel === "email" ? str(f, "subject").slice(0, LIMITS.subject) : null;
    const body = str(f, "body");
    const providerRef = str(f, "providerRef").slice(0, 120) || null;
    const rawImage = str(f, "imagePath");
    if (rawImage && !IMAGE_PATH.test(rawImage)) throw new ActionError("That picture couldn't be used. Upload it again.");
    const imagePath = rawImage && channelTakesImage(channel) ? rawImage : null;
    if (!name) throw new ActionError("Give the template a name");
    if (channel === "email" && !subject) throw new ActionError("Write a subject line");
    if (!body) throw new ActionError("Write the message");
    if (body.length > LIMITS.body[channel]) throw new ActionError(`Keep the message under ${LIMITS.body[channel]} characters`);
    const bad = unknownVars(`${subject ?? ""} ${body}`);
    if (bad.length) throw new ActionError(`Unknown detail: {{${bad[0]}}}. Use the buttons above the message.`);
    if (id) {
      if (!isUuid(id)) throw new ActionError("Template not found");
      const [t] = await db.select().from(messageTemplates).where(eq(messageTemplates.id, id));
      if (!t) throw new ActionError("Template not found");
      if (t.channel !== channel) throw new ActionError("A template's channel can't change; make a new one");
      const changed = t.name !== name || t.subject !== subject || t.body !== body || t.providerRef !== providerRef || t.imagePath !== imagePath;
      // Changing an approved message (or its picture) sends it back for approval.
      const reapprove = t.status === "approved" && (t.subject !== subject || t.body !== body || t.providerRef !== providerRef || t.imagePath !== imagePath);
      if (changed)
        await db
          .update(messageTemplates)
          .set({
            name,
            subject,
            body,
            providerRef,
            imagePath,
            updatedAt: new Date(),
            ...(reapprove ? { status: "draft" as const, approvedById: null, approvedAt: null, heroRef: null } : {}),
          })
          .where(eq(messageTemplates.id, id));
      savedId = id;
      await audit(db, me, "template.update", "message_template", id, { reapprove });
      refresh();
      return reapprove ? "Saved. It needs approval again before it can be sent." : "Saved";
    }
    const [t] = await db.insert(messageTemplates).values({ channel, name, subject, body, providerRef, imagePath, createdById: me.id }).returning({ id: messageTemplates.id });
    savedId = t.id;
    await audit(db, me, "template.create", "message_template", t.id, { channel });
    refresh();
    return "Template saved as a draft";
  });
  if (res?.ok && !str(f, "id") && savedId) redirect(`/outreach/templates/${savedId}`);
  return res;
}

export async function approveTemplateAction(_: ActionState, f: FormData): Promise<ActionState> {
  return run(async () => {
    const { me, db } = await requireMember();
    if (!canApproveTemplates(me)) throw new ActionError("Only the owner or an admin can approve templates");
    const id = str(f, "id");
    if (!isUuid(id)) throw new ActionError("Template not found");
    const heroRef = str(f, "heroRef").slice(0, 200) || null;
    const [t] = await db.select().from(messageTemplates).where(eq(messageTemplates.id, id));
    if (!t || t.status === "archived") throw new ActionError("Template not found");
    await db.update(messageTemplates).set({ status: "approved", approvedById: me.id, approvedAt: new Date(), heroRef, updatedAt: new Date() }).where(eq(messageTemplates.id, id));
    await audit(db, me, "template.approve", "message_template", id, { heroRef });
    refresh();
    revalidatePath(`/outreach/templates/${id}`);
    return "Approved. It can now be used in campaigns.";
  });
}

export async function archiveTemplateAction(_: ActionState, f: FormData): Promise<ActionState> {
  const res = await run(async () => {
    const { me, db } = await sender();
    const id = str(f, "id");
    if (!isUuid(id)) throw new ActionError("Template not found");
    await db.update(messageTemplates).set({ status: "archived", updatedAt: new Date() }).where(eq(messageTemplates.id, id));
    await audit(db, me, "template.archive", "message_template", id);
    refresh();
  });
  if (res?.ok) redirect("/outreach/templates");
  return res;
}

/* ---------- Audience and campaigns ---------- */

const filtersSchema = z.object({
  view: z.string().max(40).optional(),
  stage: z.string().max(80).optional(),
  source: z.string().max(40).optional(),
  owner: z.string().max(40).optional(),
  course: z.string().max(120).optional(),
  tag: z.string().max(80).optional(),
  from: z.string().max(10).optional(),
  to: z.string().max(10).optional(),
  leadIds: z.array(z.uuid()).max(2000).optional(),
});

function readFilters(raw: string, me: Actor): AudienceFilters {
  let v: unknown = {};
  try {
    v = JSON.parse(raw || "{}");
  } catch {
    throw new ActionError("Audience filters are not valid");
  }
  const p = filtersSchema.safeParse(v);
  if (!p.success) throw new ActionError("Audience filters are not valid");
  const out: AudienceFilters = {};
  for (const [k, val] of Object.entries(p.data)) if (val !== undefined && val !== "" && !(Array.isArray(val) && !val.length)) (out as Record<string, unknown>)[k] = val;
  if (out.view && !(out.view in AUDIENCE_VIEWS)) delete out.view;
  // Where leads came from is the owner's information only.
  if (!can(me, "leads.view_source")) delete out.source;
  return out;
}

export type AudiencePreview = { matched: number; send: number; skip: { reason: string; n: number }[]; sample: string[]; error?: string };

/** Live count for the wizard. Reads only; nothing is saved. */
export async function previewAudienceAction(channel: string, filtersJson: string): Promise<AudiencePreview> {
  try {
    const { me, db } = await sender();
    const a = await buildAudience(db, me, asChannel(channel), readFilters(filtersJson, me));
    return { matched: a.matched, send: a.send.length, skip: skipSummary(a.skip), sample: a.send.slice(0, 5).map((t) => t.name) };
  } catch (e) {
    if (e instanceof ActionError) return { matched: 0, send: 0, skip: [], sample: [], error: e.message };
    if (e && typeof e === "object" && "digest" in e) throw e;
    console.error("[outreach] preview", e instanceof Error ? e.message : e);
    return { matched: 0, send: 0, skip: [], sample: [], error: "Couldn't count the audience. Try again." };
  }
}

export async function createCampaignAction(_: ActionState, f: FormData): Promise<ActionState> {
  let id = "";
  const res = await run(async () => {
    const { me, db } = await sender();
    const name = str(f, "name").slice(0, LIMITS.name);
    const templateId = str(f, "templateId");
    const when = str(f, "when") === "later" ? "later" : "now";
    if (!name) throw new ActionError("Give the campaign a name");
    if (!isUuid(templateId)) throw new ActionError("Pick a template");
    const [t] = await db.select().from(messageTemplates).where(eq(messageTemplates.id, templateId));
    if (!t || t.status !== "approved") throw new ActionError("Only approved templates can be sent");
    const filters = readFilters(str(f, "filters"), me);
    const aud = await buildAudience(db, me, t.channel, filters);
    if (!aud.send.length) throw new ActionError("Nobody in this audience can receive it");
    if (aud.send.length > BIG_SEND && Number(str(f, "confirmCount")) !== aud.send.length)
      throw new ActionError(`Type ${aud.send.length} to confirm sending to that many students`);
    let scheduledAt: Date | null = null;
    if (when === "later") {
      scheduledAt = fromLocalInput(str(f, "scheduledAt"));
      if (!scheduledAt || scheduledAt.getTime() < Date.now() + 60_000) throw new ActionError("Pick a time in the future");
      if (scheduledAt.getTime() > Date.now() + 60 * 86_400_000) throw new ActionError("Schedule within the next 60 days");
    }
    const [c] = await db
      .insert(campaigns)
      .values({
        name,
        channel: t.channel,
        templateId: t.id,
        subject: t.subject,
        body: t.body,
        imagePath: t.imagePath,
        filters,
        status: scheduledAt ? "scheduled" : "draft",
        scheduledAt,
        testMode: providerFor(t.channel) === null,
        total: aud.send.length,
        skipped: aud.skip.length,
        createdById: me.id,
      })
      .returning({ id: campaigns.id });
    id = c.id;
    await audit(db, me, scheduledAt ? "campaign.schedule" : "campaign.send", "campaign", c.id, { channel: t.channel, students: aud.send.length });
    if (!scheduledAt) {
      await startCampaign(db, me, c.id);
      after(async () => {
        await sendBatch(await getDb()).catch((e) => console.error("[outreach] first batch", e instanceof Error ? e.message : e));
      });
    }
    refresh();
  });
  if (res?.ok && id) redirect(`/outreach/${id}`);
  return res;
}

async function owned(me: Actor, campaignId: string) {
  if (!isUuid(campaignId)) throw new ActionError("Campaign not found");
  const db = await getDb();
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
  if (!c) throw new ActionError("Campaign not found");
  if (!canApproveTemplates(me) && c.createdById !== me.id) throw new ActionError("Only the person who made it, the owner or an admin can change this campaign");
  return { db, c };
}

export async function campaignControlAction(_: ActionState, f: FormData): Promise<ActionState> {
  return run(async () => {
    const { me } = await sender();
    const { db, c } = await owned(me, str(f, "id"));
    const op = str(f, "op");
    const now = new Date();
    if (op === "pause") {
      if (c.status !== "sending" && c.status !== "scheduled") throw new ActionError("Only a running or scheduled campaign can be paused");
      await db.update(campaigns).set({ status: "paused", updatedAt: now }).where(eq(campaigns.id, c.id));
    } else if (op === "resume") {
      if (c.status !== "paused") throw new ActionError("This campaign isn't paused");
      // A scheduled campaign that never started goes back to its schedule (or starts now if that time has passed).
      const started = !!c.startedAt;
      await db
        .update(campaigns)
        .set({ status: started ? "sending" : "scheduled", scheduledAt: started ? c.scheduledAt : c.scheduledAt && c.scheduledAt > now ? c.scheduledAt : now, updatedAt: now })
        .where(eq(campaigns.id, c.id));
      after(async () => {
        await sendBatch(await getDb()).catch(() => {});
      });
    } else if (op === "cancel") {
      if (c.status === "done" || c.status === "cancelled") throw new ActionError("This campaign has already ended");
      await db.update(campaigns).set({ status: "cancelled", finishedAt: now, updatedAt: now }).where(eq(campaigns.id, c.id));
    } else throw new ActionError("Unknown action");
    await audit(db, me, `campaign.${op}`, "campaign", c.id);
    revalidatePath(`/outreach/${c.id}`);
    refresh();
    return op === "pause" ? "Paused" : op === "resume" ? "Resumed" : "Cancelled. Nothing more will be sent.";
  });
}

/* ---------- Opt-outs ---------- */

export async function addOptOutAction(_: ActionState, f: FormData): Promise<ActionState> {
  return run(async () => {
    const { me, db } = await sender();
    const ch = str(f, "channel");
    const channel = ch === "all" ? "all" : asChannel(ch);
    const address = await optOut(db, { channel, address: str(f, "address"), reason: str(f, "reason") || "Added by the team", byId: me.id });
    await audit(db, me, "optout.add", "contact_optout", null, { channel });
    revalidatePath("/outreach/opt-outs");
    return `${address} won't get ${channel === "all" ? "any campaign" : channel === "email" ? "campaign emails" : `${channel} campaigns`}`;
  });
}

export async function removeOptOutAction(_: ActionState, f: FormData): Promise<ActionState> {
  return run(async () => {
    const { me, db } = await sender();
    if (!canApproveTemplates(me)) throw new ActionError("Only the owner or an admin can remove an opt-out");
    const id = str(f, "id");
    if (!isUuid(id)) throw new ActionError("Not found");
    const gone = await db.delete(contactOptouts).where(and(eq(contactOptouts.id, id), inArray(contactOptouts.channel, ["email", "whatsapp", "sms", "voice", "all"]))).returning({ id: contactOptouts.id });
    if (!gone.length) throw new ActionError("Not found");
    await audit(db, me, "optout.remove", "contact_optout", id);
    revalidatePath("/outreach/opt-outs");
    return "Removed. They can get campaigns again.";
  });
}
