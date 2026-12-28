import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { getDb, type DB } from "../src/db/index.ts";
import { campaignMessages, campaigns, leads, statuses, teamMembers } from "../src/db/schema.ts";
import { DEFAULT_STATUSES } from "../src/lib/defaults.ts";
import { actorOf } from "../src/lib/permissions.ts";
import { buildAudience, canSendCampaigns, optOut, sendBatch, startCampaign } from "../src/lib/outreach.ts";
import { inQuietHours, renderText, smsParts, unknownVars, varsWithoutFallback, voiceSeconds } from "../src/lib/outreachText.ts";

process.env.DATABASE_URL ??= "postgres://crm:crm@localhost:5432/crm_test";
let db: DB;
// Monday 21 Dec 2026, 11:30 India time.
const now = new Date("2026-12-21T06:00:00Z");
const night = new Date("2026-12-21T17:00:00Z"); // 22:30 India time

async function reset() {
  db ??= await getDb();
  await db.execute(sql`truncate campaign_messages, campaigns, message_templates, contact_optouts, notifications, activities, intake_events, audit_log, leads, settings, team_members, teams restart identity cascade`);
  for (const s of DEFAULT_STATUSES) await db.insert(statuses).values(s).onConflictDoNothing();
}
beforeEach(reset);
after(reset);

async function owner() {
  const [m] = await db.insert(teamMembers).values({ name: "Owner", email: "owner@example.test", role: "super_admin" }).returning();
  return actorOf(m);
}
async function lead(v: Partial<typeof leads.$inferInsert> & { name: string }) {
  const [l] = await db.insert(leads).values({ source: "manual", ...v }).returning();
  return l;
}
async function campaign(me: { id: string }, extra: Partial<typeof campaigns.$inferInsert> = {}) {
  const [c] = await db
    .insert(campaigns)
    .values({ name: "Test", channel: "email", subject: "Hi {{name}}", body: "Hello {{name}}, about {{course|your course}}", createdById: me.id, ...extra })
    .returning();
  return c;
}

test("templates fill student details, with fallbacks for missing ones", () => {
  assert.equal(renderText("Hi {{name}}, {{course|your course}} at {{ university }}", { name: "Riya", university: "Amity" }), "Hi Riya, your course at Amity");
  assert.deepEqual(unknownVars("Hi {{name}} {{fees}}"), ["fees"]);
  assert.deepEqual(varsWithoutFallback("{{name}} {{course}} {{city|your city}}"), ["course"]);
});

test("SMS parts and voice length", () => {
  assert.deepEqual(smsParts("a".repeat(160)), { parts: 1, chars: 160, unicode: false });
  assert.equal(smsParts("a".repeat(161)).parts, 2);
  assert.equal(smsParts("नमस्ते").unicode, true);
  assert.equal(voiceSeconds("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twenty-one twenty-two twenty-three"), 10);
});

test("WhatsApp, SMS and voice wait for 9 am; email does not", () => {
  assert.equal(inQuietHours("whatsapp", night), true);
  assert.equal(inQuietHours("sms", now), false);
  assert.equal(inQuietHours("email", night), false);
});

test("only owners, admins and people given outreach.send can send", async () => {
  const me = await owner();
  assert.equal(canSendCampaigns(me), true);
  const [c] = await db.insert(teamMembers).values({ name: "Asha", email: "asha@example.test", role: "counsellor" }).returning();
  assert.equal(canSendCampaigns(actorOf(c)), false);
  const [mk] = await db.insert(teamMembers).values({ name: "Mo", email: "mo@example.test", role: "marketing_manager" }).returning();
  assert.equal(canSendCampaigns(actorOf(mk)), true);
});

test("audience leaves out students with no address, junk, opted out and duplicates", async () => {
  const me = await owner();
  await lead({ name: "Riya Sharma", email: "riya@example.com", phone: "9876500001" });
  await lead({ name: "No Email", phone: "9876500002" });
  await lead({ name: "Junk", email: "junk@example.com", phone: "9876500003", statusKey: DEFAULT_STATUSES.find((s) => s.isJunk)!.key });
  await lead({ name: "Opted", email: "opt@example.com", phone: "9876500004" });
  await lead({ name: "Twin", email: "RIYA@example.com", phone: "9876500005" });
  await optOut(db, { channel: "email", address: "opt@example.com", reason: "Asked" });
  const a = await buildAudience(db, me, "email", {});
  assert.equal(a.matched, 5);
  assert.deepEqual(a.send.map((t) => t.address), ["riya@example.com"]);
  assert.deepEqual(a.skip.map((s) => s.reason).sort(), ["Marked junk", "No email address", "Opted out", "Same address as another student"]);
  // The same students on WhatsApp: everyone has a mobile, only junk is left out.
  const w = await buildAudience(db, me, "whatsapp", {});
  assert.equal(w.send.length, 4);
});

test("hand-picked students: only those", async () => {
  const me = await owner();
  const a = await lead({ name: "A", email: "a@example.com" });
  await lead({ name: "B", email: "b@example.com" });
  const aud = await buildAudience(db, me, "email", { leadIds: [a.id] });
  assert.deepEqual(aud.send.map((t) => t.leadId), [a.id]);
});

test("a campaign snapshots its audience, sends in test mode and finishes", async () => {
  const me = await owner();
  await lead({ name: "Riya Sharma", email: "riya@example.com", course: "MBA" });
  await lead({ name: "Aman", email: "aman@example.com" });
  await lead({ name: "Nobody" });
  const c = await campaign(me);
  const r = await startCampaign(db, me, c.id, now);
  assert.deepEqual(r, { total: 2, skipped: 1 });
  await assert.rejects(startCampaign(db, me, c.id, now), /already started/);
  const out: { to: string; body: string; subject: string | null }[] = [];
  const res = await sendBatch(db, now, 200, () => ({ name: "spy", send: async (m) => (out.push(m), { ok: true, id: "x" }) }));
  assert.equal(res.sent, 2);
  const riya = out.find((m) => m.to === "riya@example.com")!;
  assert.equal(riya.subject, "Hi Riya");
  assert.match(riya.body, /^Hello Riya, about MBA/);
  assert.match(riya.body, /Unsubscribe: https?:\/\/.+\/unsubscribe\/[0-9a-f-]{36}$/);
  assert.match(out.find((m) => m.to === "aman@example.com")!.body, /about your course/);
  const [done] = await db.select().from(campaigns).where(eq(campaigns.id, c.id));
  assert.equal(done.status, "done");
});

test("test mode sends nothing out but records it", async () => {
  const me = await owner();
  await lead({ name: "Riya", email: "riya@example.com" });
  const c = await campaign(me);
  await startCampaign(db, me, c.id, now);
  assert.equal((await sendBatch(db, now)).sent, 1);
  const [m] = await db.select().from(campaignMessages).where(eq(campaignMessages.status, "sent"));
  assert.match(m.providerId ?? "", /^test-/);
});

test("WhatsApp campaigns wait through the night", async () => {
  const me = await owner();
  await lead({ name: "Riya", phone: "9876500001" });
  const c = await campaign(me, { channel: "whatsapp", subject: null });
  await startCampaign(db, me, c.id, night);
  assert.equal((await sendBatch(db, night)).sent, 0);
  assert.equal((await sendBatch(db, now)).sent, 1);
});

test("failures retry, then give up after three tries", async () => {
  const me = await owner();
  await lead({ name: "Riya", email: "riya@example.com" });
  const c = await campaign(me);
  await startCampaign(db, me, c.id, now);
  const bad = () => ({ name: "bad", send: async () => ({ ok: false as const, error: "Mailbox full", retry: true }) });
  await sendBatch(db, now, 200, bad);
  await sendBatch(db, now, 200, bad);
  let [m] = await db.select().from(campaignMessages);
  assert.equal(m.status, "queued");
  await sendBatch(db, now, 200, bad);
  [m] = await db.select().from(campaignMessages);
  assert.equal(m.status, "failed");
  assert.equal(m.reason, "Mailbox full");
});

test("opting out skips messages still waiting", async () => {
  const me = await owner();
  await lead({ name: "Riya", email: "riya@example.com" });
  const c = await campaign(me);
  await startCampaign(db, me, c.id, now);
  await optOut(db, { channel: "email", address: "Riya@Example.com", reason: "Unsubscribe link" });
  assert.equal((await sendBatch(db, now)).sent, 0);
  const [m] = await db.select().from(campaignMessages);
  assert.equal(m.status, "skipped");
});

test("scheduled campaigns start when due", async () => {
  const me = await owner();
  await lead({ name: "Riya", email: "riya@example.com" });
  const c = await campaign(me, { status: "scheduled", scheduledAt: new Date(now.getTime() + 3_600_000) });
  assert.equal((await sendBatch(db, now)).sent, 0);
  assert.equal((await sendBatch(db, new Date(now.getTime() + 3_700_000))).sent, 1);
  const [d] = await db.select().from(campaigns).where(eq(campaigns.id, c.id));
  assert.equal(d.status, "done");
});

test("pictures: JPG and PNG only, safe paths only", async () => {
  const { sniffImage, pathFromName, imageSrc, IMAGE_PATH } = await import("../src/lib/outreachImage.ts");
  assert.equal(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.ext, "jpg");
  assert.equal(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))?.ext, "png");
  assert.equal(sniffImage(new TextEncoder().encode("GIF89a")), null);
  assert.equal(sniffImage(new TextEncoder().encode("<svg")), null);
  assert.equal(pathFromName("abc-123.png"), "outreach/abc-123.png");
  assert.equal(pathFromName("../leads/x.pdf"), null);
  assert.equal(pathFromName("x.svg"), null);
  assert.equal(IMAGE_PATH.test("leads/123/doc.jpg"), false);
  assert.equal(imageSrc("outreach/a1.jpg"), "/media/outreach/a1.jpg");
  assert.equal(imageSrc("leads/a1.jpg"), null);
});

test("the campaign's picture goes out with every message", async () => {
  const me = await owner();
  await lead({ name: "Riya", email: "riya@example.com" });
  const c = await campaign(me, { imagePath: "outreach/banner-abc.png" });
  await startCampaign(db, me, c.id, now);
  const out: { imageUrl: string | null }[] = [];
  await sendBatch(db, now, 200, () => ({ name: "spy", send: async (m) => (out.push(m), { ok: true, id: "x" }) }));
  assert.match(out[0].imageUrl ?? "", /^https?:\/\/.+\/media\/outreach\/banner-abc\.png$/);
});
