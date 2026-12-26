"use server";
import { sourceFromText } from "@/lib/sources";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  adSpend,
  imports,
  ROLES,
  rolePermissions,
  routingRules,
  sourceEnum,
  statuses,
  teamMembers,
  teams,
} from "@/db/schema";
import type { DB } from "@/db";
import { DEFAULT_SETTINGS, type CrmSettings } from "@/lib/defaults";
import { deleteMember } from "@/lib/members";
import { intakeLead } from "@/lib/intake";
import { ActionError } from "@/lib/leadActions";
import { ALL_PERMISSIONS, can, type Permission } from "@/lib/permissions";
import { requireMember, requirePerm } from "@/lib/server/session";
import { getSettings, saveSetting } from "@/lib/settings";
import { REQUIRABLE } from "@/lib/automations";
import { audit, run, str, type ActionState } from "./common";

const uuid = (v: string) => z.uuid().safeParse(v).success;

/* ---------- Employees ---------- */

const memberSchema = z.object({
  name: z.string().min(1).max(80),
  email: z.email().max(200),
  phone: z.string().max(20),
  role: z.enum(ROLES),
  teamId: z.string(),
  branch: z.string().max(80),
  dailyCap: z.coerce.number().int().min(0).max(500),
  maxOpen: z.coerce.number().int().min(0).max(5000),
  weight: z.coerce.number().int().min(1).max(10),
  workStart: z.string().regex(/^\d{2}:\d{2}$/),
  workEnd: z.string().regex(/^\d{2}:\d{2}$/),
  languages: z.string().max(200),
  onLeaveUntil: z.string().max(10),
});

export async function saveMemberAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requirePerm("team.manage");
  return run(async () => {
    const id = str(f, "id");
    const v = memberSchema.safeParse(Object.fromEntries(Object.keys(memberSchema.shape).map((k) => [k, str(f, k)])));
    if (!v.success) throw new ActionError("Check: " + v.error.issues.map((i) => i.path.join(".")).join(", "));
    if (v.data.role === "partner") throw new ActionError("Give partners a login from their page under Partners");
    if (v.data.role === "super_admin" && me.role !== "super_admin") throw new ActionError("Only a super admin can make a super admin");
    const data = {
      name: v.data.name,
      email: v.data.email.toLowerCase(),
      phone: v.data.phone || null,
      role: v.data.role,
      teamId: uuid(v.data.teamId) ? v.data.teamId : null,
      branch: v.data.branch || null,
      dailyCap: v.data.dailyCap,
      maxOpen: v.data.maxOpen,
      weight: v.data.weight,
      workStart: v.data.workStart,
      workEnd: v.data.workEnd,
      workDays: f.getAll("workDays").map(Number).filter((n) => n >= 0 && n <= 6),
      languages: v.data.languages.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 10),
      onLeaveUntil: /^\d{4}-\d{2}-\d{2}$/.test(v.data.onLeaveUntil) ? v.data.onLeaveUntil : null,
      receivesLeads: f.get("receivesLeads") === "on",
      active: f.get("active") === "on",
    };
    if (id) {
      const [t] = await db.select().from(teamMembers).where(eq(teamMembers.id, id));
      if (!t) throw new ActionError("Not found");
      if (t.role === "super_admin" && me.role !== "super_admin") throw new ActionError("Only a super admin can change a super admin");
      if (t.id === me.id && (!data.active || data.role !== me.role)) throw new ActionError("You can't remove your own access or change your own role");
      await db.update(teamMembers).set(data).where(eq(teamMembers.id, id));
      await audit(db, me, "member.update", "team_member", id, { email: data.email, role: data.role, active: data.active });
    } else {
      const [dupe] = await db.select({ id: teamMembers.id }).from(teamMembers).where(sql`lower(${teamMembers.email}) = ${data.email}`);
      if (dupe) throw new ActionError("That email is already on the team");
      const [row] = await db.insert(teamMembers).values(data).returning({ id: teamMembers.id });
      await audit(db, me, "member.create", "team_member", row.id, { email: data.email, role: data.role });
    }
    revalidatePath("/employees");
    return id ? "Saved" : `${data.name} added. They sign in with ${data.email}.`;
  });
}

/* ---------- Teams ---------- */

export async function saveTeamAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requirePerm("team.manage");
  return run(async () => {
    const id = str(f, "id");
    if (f.get("delete") === "1" && id) {
      await db.update(teamMembers).set({ teamId: null }).where(eq(teamMembers.teamId, id));
      await db.delete(teams).where(eq(teams.id, id));
      await audit(db, me, "team.delete", "team", id);
      revalidatePath("/teams");
      return "Team removed. Its members are now without a team.";
    }
    const name = str(f, "name").slice(0, 80);
    if (!name) throw new ActionError("Give the team a name");
    const leaderId = uuid(str(f, "leaderId")) ? str(f, "leaderId") : null;
    const data = { name, branch: str(f, "branch").slice(0, 80) || null, leaderId };
    let teamId = id;
    if (id) await db.update(teams).set(data).where(eq(teams.id, id));
    else teamId = (await db.insert(teams).values(data).returning({ id: teams.id }))[0].id;
    const members = f.getAll("memberIds").map(String).filter(uuid);
    await db.update(teamMembers).set({ teamId: null }).where(and(eq(teamMembers.teamId, teamId), sql`${teamMembers.id} <> all(${members.length ? members : ["00000000-0000-0000-0000-000000000000"]}::uuid[])`));
    for (const m of members) await db.update(teamMembers).set({ teamId }).where(eq(teamMembers.id, m));
    await audit(db, me, id ? "team.update" : "team.create", "team", teamId, { name, members: members.length });
    revalidatePath("/teams");
    return "Team saved";
  });
}

/* ---------- Settings ---------- */

const generalSchema = z.object({
  mode: z.enum(["round_robin", "load_balanced", "random", "weighted", "performance"]),
  firstCallMinutes: z.coerce.number().int().min(1).max(1440),
  reassignAfterMinutes: z.coerce.number().int().min(0).max(1440),
  minutesPerLead: z.coerce.number().int().min(0).max(60),
  staleDays: z.coerce.number().int().min(0).max(60),
  maxUncalled: z.coerce.number().int().min(0).max(500),
  idleMinutes: z.coerce.number().int().min(0).max(480),
  burstCalls: z.coerce.number().int().min(3).max(100),
  summaryAt: z.string().regex(/^(\d{2}:\d{2})?$/),
  maxBreakMinutes: z.coerce.number().int().min(0).max(480),
});

export async function saveGeneralAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requirePerm("settings.manage");
  return run(async () => {
    const v = generalSchema.safeParse(Object.fromEntries(Object.keys(generalSchema.shape).map((k) => [k, str(f, k)])));
    if (!v.success) throw new ActionError("Check the fields");
    const fallbackIds = f.getAll("fallbackIds").map(String).filter(uuid).slice(0, 20);
    await saveSetting(db, "distribution", { mode: v.data.mode, preferOnShift: f.get("preferOnShift") === "on", onlySignedIn: f.get("onlySignedIn") === "on", fallbackIds, maxUncalled: v.data.maxUncalled });
    await saveSetting(db, "duplicates", { mergeOnEmail: f.get("mergeOnEmail") === "on", flagSameName: f.get("flagSameName") === "on" });
    await saveSetting(db, "sla", { firstCallMinutes: v.data.firstCallMinutes, reassignAfterMinutes: v.data.reassignAfterMinutes, minutesPerLead: v.data.minutesPerLead, staleDays: v.data.staleDays });
    await saveSetting(db, "reEnquiry", { reopenClosed: f.get("reopenClosed") === "on" });
    await saveSetting(db, "monitoring", { idleMinutes: v.data.idleMinutes, burstCalls: v.data.burstCalls, summaryAt: v.data.summaryAt, maxBreakMinutes: v.data.maxBreakMinutes });
    await audit(db, me, "settings.general", "settings", null, v.data);
    revalidatePath("/settings");
    return "Settings saved";
  });
}

export async function saveListsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requirePerm("settings.manage");
  return run(async () => {
    const list = (k: string) => str(f, k).split("\n").map((x) => x.trim().slice(0, 120)).filter(Boolean).slice(0, 300);
    // Check everything before saving anything, so a bad line doesn't half-save the form.
    const days = list("holidays");
    const bad = days.filter((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(new Date(`${d}T00:00:00Z`).getTime()));
    if (bad.length) throw new ActionError(`Write holidays as YYYY-MM-DD, one per line (check: ${bad.slice(0, 3).join(", ")})`);
    await saveSetting(db, "universities", list("universities"));
    await saveSetting(db, "courses", list("courses"));
    await saveSetting(db, "intakes", list("intakes"));
    await saveSetting(db, "campuses", list("campuses"));
    await saveSetting(db, "departments", list("departments"));
    await saveSetting(db, "documentTypes", list("documentTypes"));
    const reasons = [...new Set(list("closeReasons").map((x) => x.slice(0, 80)))].slice(0, 30);
    await saveSetting(db, "closeReasons", reasons.length ? reasons : DEFAULT_SETTINGS.closeReasons);
    await saveSetting(db, "tags", [...new Set(list("tags").map((x) => x.slice(0, 40)))].slice(0, 40));
    await saveSetting(db, "holidays", [...new Set(days)].sort().slice(0, 100));
    await audit(db, me, "settings.lists", "settings", null);
    revalidatePath("/settings");
    return "Lists saved";
  });
}

const businessSchema = z.object({
  name: z.string().trim().min(2, "Business name is needed").max(120),
  email: z.union([z.literal(""), z.string().trim().email("Check the email")]),
  phone: z.string().trim().max(30),
  whatsapp: z.string().trim().max(30),
  website: z.union([z.literal(""), z.string().trim().url("Website must start with https://").max(200)]),
  address: z.string().trim().max(400),
  gstin: z.string().trim().max(20),
});

/** The business details used on statements, exports and messages. */
export async function saveBusinessAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requirePerm("settings.manage");
  return run(async () => {
    const v = businessSchema.safeParse({ name: str(f, "name"), email: str(f, "email"), phone: str(f, "phone"), whatsapp: str(f, "whatsapp"), website: str(f, "website"), address: str(f, "address"), gstin: str(f, "gstin") });
    if (!v.success) throw new ActionError(v.error.issues[0]?.message ?? "Check the details");
    const before = (await getSettings(db)).business;
    await saveSetting(db, "business", v.data);
    await audit(db, me, "settings.business", "settings", null, { before, after: v.data });
    revalidatePath("/settings");
    return "Business details saved";
  });
}

const templatesSchema = z.object({
  messageTemplates: z.array(z.object({ name: z.string().min(1).max(60), text: z.string().min(1).max(1000) })).max(40),
  followUpTemplates: z
    .array(
      z.object({
        name: z.string().min(1).max(60),
        note: z.string().max(500),
        inDays: z.coerce.number().int().min(0).max(365),
        hour: z.coerce.number().int().min(0).max(23),
        stage: z.string().max(60).optional(),
      }),
    )
    .max(40),
});

export async function saveTemplatesAction(data: Pick<CrmSettings, "messageTemplates" | "followUpTemplates">): Promise<ActionState> {
  const { me, db } = await requirePerm("settings.manage");
  return run(async () => {
    const v = templatesSchema.safeParse(data);
    if (!v.success) throw new ActionError("Each template needs a name and text");
    await saveSetting(db, "messageTemplates", v.data.messageTemplates);
    await saveSetting(db, "followUpTemplates", v.data.followUpTemplates.map((t) => ({ ...t, stage: t.stage || undefined })));
    await audit(db, me, "settings.templates", "settings", null);
    revalidatePath("/settings");
    return "Templates saved";
  });
}

/** Only known fields and real stages are accepted as stage rules. */
async function stageRules(db: DB, f: FormData) {
  const cfg = await getSettings(db);
  const fields = new Set([...Object.keys(REQUIRABLE), ...cfg.customFields.map((c) => `custom:${c.key}`)]);
  const keys = new Set((await db.select({ key: statuses.key }).from(statuses)).map((x) => x.key));
  return {
    requiredFields: f.getAll("requiredFields").map(String).filter((x) => fields.has(x)),
    allowedFrom: f.getAll("allowedFrom").map(String).filter((x) => keys.has(x)),
    needsReason: f.get("needsReason") === "on",
  };
}

const customFieldSchema = z
  .array(
    z.object({
      key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
      label: z.string().min(1).max(60),
      type: z.enum(["text", "number", "date", "select"]),
      options: z.array(z.string().min(1).max(60)).max(40),
    }),
  )
  .max(30);

export async function saveCustomFieldsAction(fields: CrmSettings["customFields"]): Promise<ActionState> {
  const { me, db } = await requirePerm("settings.manage");
  return run(async () => {
    const v = customFieldSchema.safeParse(fields);
    if (!v.success) throw new ActionError("Each field needs a name; keys use lowercase letters, numbers and _");
    if (new Set(v.data.map((x) => x.key)).size !== v.data.length) throw new ActionError("Two fields have the same key");
    await saveSetting(db, "customFields", v.data.map((x) => ({ ...x, options: x.type === "select" ? x.options : [] })));
    await audit(db, me, "settings.custom_fields", "settings", null, { keys: v.data.map((x) => x.key) });
    revalidatePath("/settings");
    return "Custom fields saved";
  });
}

export async function saveStageAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requirePerm("settings.manage");
  return run(async () => {
    const key = str(f, "key");
    const label = str(f, "label").slice(0, 60);
    if (!label) throw new ActionError("Give the stage a name");
    const tone = ["info", "warn", "good", "best", "bad", "neutral"].includes(str(f, "tone")) ? str(f, "tone") : "neutral";
    const data = {
      label,
      tone,
      nextAction: str(f, "nextAction").slice(0, 200) || null,
      needsFollowUp: f.get("needsFollowUp") === "on",
      active: f.get("active") === "on",
      sort: Number(str(f, "sort")) || 50,
      ...(await stageRules(db, f)),
    };
    if (key) {
      const [cur] = await db.select().from(statuses).where(eq(statuses.key, key));
      if (!cur) throw new ActionError("Not found");
      if (!data.active && ["new_enquiry", "assigned", "contact_attempted", "contacted", "not_reachable", "invalid"].includes(key))
        throw new ActionError("This stage is used by the automatic rules and can't be switched off");
      await db.update(statuses).set(data).where(eq(statuses.key, key));
    } else {
      const kind = str(f, "kind") === "outcome" ? "outcome" : "pipeline";
      const newKey = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
      if (!newKey) throw new ActionError("Use letters in the name");
      const [clash] = await db.select().from(statuses).where(eq(statuses.key, newKey));
      if (clash) throw new ActionError("A stage with that name exists");
      await db.insert(statuses).values({
        key: newKey,
        kind,
        ...data,
        isClosed: kind === "outcome",
        isContacted: f.get("isContacted") === "on",
        isQualified: f.get("isQualified") === "on",
        isApplied: f.get("isApplied") === "on",
      });
    }
    await audit(db, me, key ? "stage.update" : "stage.create", "stage", key || label);
    revalidatePath("/settings");
    return "Stage saved";
  });
}

export async function savePermissionsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (me.role !== "super_admin") throw new ActionError("Only a super admin can change permissions");
    const role = z.enum(ROLES).safeParse(str(f, "role"));
    if (!role.success) throw new ActionError("Unknown role");
    if (role.data === "super_admin") throw new ActionError("Super admins always have every permission");
    const perms = f.getAll("perm").map(String).filter((p): p is Permission => (ALL_PERMISSIONS as string[]).includes(p));
    await db
      .insert(rolePermissions)
      .values({ role: role.data, permissions: perms })
      .onConflictDoUpdate({ target: rolePermissions.role, set: { permissions: perms, updatedAt: new Date() } });
    await audit(db, me, "permissions.update", "role", role.data, { perms });
    revalidatePath("/settings");
    return "Permissions saved";
  });
}

export async function saveRuleAction(_: ActionState, f: FormData): Promise<ActionState> {
  const { me, db } = await requirePerm("settings.manage");
  return run(async () => {
    const id = str(f, "id");
    if (f.get("delete") === "1" && id) {
      await db.delete(routingRules).where(eq(routingRules.id, id));
      await audit(db, me, "rule.delete", "routing_rule", id);
      revalidatePath("/settings");
      return "Rule removed";
    }
    const name = str(f, "name").slice(0, 80);
    if (!name) throw new ActionError("Give the rule a name");
    const list = (k: string) => str(f, k).split(",").map((s) => s.trim()).filter(Boolean).slice(0, 30);
    const match = {
      source: f.getAll("source").map(String).slice(0, 20),
      university: list("university"),
      course: list("course"),
      language: list("language"),
      state: list("state"),
      city: list("city"),
      campaign: list("campaign"),
      priority: f.getAll("leadPriority").map(String).filter((p) => ["high", "medium", "low"].includes(p)),
    };
    const memberIds = f.getAll("memberIds").map(String).filter(uuid);
    const teamIds = f.getAll("teamIds").map(String).filter(uuid);
    const branch = str(f, "branch").slice(0, 80) || null;
    if (!memberIds.length && !teamIds.length && !branch) throw new ActionError("Pick who gets these leads: people, a team or a branch");
    const data = { name, match, memberIds, teamIds, branch, priority: Number(str(f, "priority")) || 100, active: f.get("active") === "on" };
    if (id) await db.update(routingRules).set(data).where(eq(routingRules.id, id));
    else await db.insert(routingRules).values(data);
    await audit(db, me, id ? "rule.update" : "rule.create", "routing_rule", id || null, { name });
    revalidatePath("/settings");
    return "Rule saved";
  });
}

/* ---------- Lead import ---------- */

export type ImportResult = { error?: string; total?: number; created?: number; repeats?: number; failed?: { row: number; error: string }[] };

export async function importLeadsAction(input: { filename: string; rows: Record<string, string>[]; assign: string; source: string }): Promise<ImportResult> {
  const { me, db } = await requirePerm("leads.import");
  const rows = z.array(z.record(z.string(), z.string().max(2000))).max(5000).safeParse(input.rows);
  if (!rows.success) return { error: "The file has too many rows (5,000 at most) or a cell is too long." };
  const source = z.enum(sourceEnum.enumValues).safeParse(input.source);
  const cfg = await getSettings(db);
  const [sts, team] = await Promise.all([db.select().from(statuses), db.select().from(teamMembers)]);
  const stageBy = new Map<string, string>();
  for (const s of sts) [s.key, s.label, ...s.aliases].forEach((n) => stageBy.set(n.toLowerCase(), s.key));
  const memberBy = new Map<string, string>();
  for (const t of team.filter((t) => t.active && t.role !== "partner")) [t.email, t.name].forEach((n) => memberBy.set(n.toLowerCase(), t.id));
  const assignOk = can(me, "leads.assign");
  let created = 0;
  let repeats = 0;
  const failed: { row: number; error: string }[] = [];
  for (const [i, r] of rows.data.entries()) {
    const fromFile = r.owner ? memberBy.get(r.owner.trim().toLowerCase()) : undefined;
    const ownerId = !assignOk ? null : input.assign === "file" ? fromFile ?? null : input.assign === "auto" ? null : uuid(input.assign) ? input.assign : null;
    const statusKey = r.status ? stageBy.get(r.status.trim().toLowerCase()) : undefined;
    if (r.status && !statusKey) {
      failed.push({ row: i + 2, error: `Unknown stage "${r.status.slice(0, 40)}"` });
      continue;
    }
    const answers: Record<string, string> = {};
    if (r.received) answers.received_originally = r.received.slice(0, 40);
    // The file's own Source column sets the source ("Sudhankar WhatsApp Lead" → WhatsApp); the exact
    // words are kept as the source detail, so who or what sent the lead is not lost.
    const rowSource = sourceFromText(r.source);
    try {
      const res = await intakeLead(
        db,
        {
          name: r.name,
          phone: r.phone,
          whatsapp: r.whatsapp,
          email: r.email,
          city: r.city,
          state: r.state,
          course: r.course,
          university: r.university,
          qualification: r.qualification,
          intake: r.intake,
          campaign: r.campaign,
          adSet: r.adset,
          adName: r.ad,
          notes: r.notes,
          campus: r.campus,
          parentName: r.parentName,
          parentPhone: r.parentPhone,
          parentRelation: r.parentRelation,
          sourceDetail: r.source?.trim().slice(0, 120) || undefined,
          custom: Object.fromEntries(cfg.customFields.filter((c) => r[`custom_${c.key}`]).map((c) => [c.key, r[`custom_${c.key}`].slice(0, 300)])),
          answers,
        },
        { source: rowSource ?? (source.success ? source.data : "import"), cfg, actorId: me.id, ownerId, statusKey: statusKey ?? null },
      );
      if (res.result === "created") created++;
      else if (res.result === "repeat") repeats++;
      else if (res.result === "rejected") failed.push({ row: i + 2, error: res.error });
    } catch (e) {
      console.error("[import]", e instanceof Error ? e.message : e);
      failed.push({ row: i + 2, error: "Could not save" });
    }
  }
  await db.insert(imports).values({ byId: me.id, filename: input.filename.slice(0, 200), total: rows.data.length, created, repeats, failed: failed.length, errors: failed.slice(0, 500) });
  await audit(db, me, "import", "lead", null, { rows: rows.data.length, created, repeats, failed: failed.length });
  revalidatePath("/leads");
  return { total: rows.data.length, created, repeats, failed: failed.slice(0, 100) };
}

/* ---------- Ad spend ---------- */

export async function importSpendAction(input: {
  source: string;
  rows: { day: string; campaign: string; adSet: string; adName: string; amount: string }[];
}): Promise<ActionState> {
  const { me, db } = await requirePerm("campaigns.view", "leads.view_source");
  return run(async () => {
    if (!can(me, "leads.import") && !can(me, "settings.manage")) throw new ActionError("Your role can't import spend");
    const source = z.enum(["meta", "google_ads", "google_lead_form"]).safeParse(input.source);
    if (!source.success) throw new ActionError("Pick Meta or Google");
    if (input.rows.length > 20_000) throw new ActionError("Too many rows");
    let n = 0;
    let skipped = 0;
    for (const r of input.rows) {
      const day = parseDay(r.day);
      const amount = Number(String(r.amount).replace(/[₹,\s]/g, ""));
      if (!day || !Number.isFinite(amount) || amount < 0) {
        skipped++;
        continue;
      }
      const v = {
        day,
        source: source.data,
        campaign: (r.campaign ?? "").trim().slice(0, 200),
        adSet: (r.adSet ?? "").trim().slice(0, 200),
        adName: (r.adName ?? "").trim().slice(0, 200),
        amountPaise: Math.round(amount * 100),
      };
      await db
        .insert(adSpend)
        .values(v)
        .onConflictDoUpdate({ target: [adSpend.day, adSpend.source, adSpend.campaign, adSpend.adSet, adSpend.adName], set: { amountPaise: v.amountPaise, importedAt: new Date() } });
      n++;
    }
    await audit(db, me, "spend.import", "ad_spend", null, { source: source.data, rows: n, skipped });
    revalidatePath("/campaigns");
    return `${n} spend rows saved${skipped ? `, ${skipped} skipped (no date or amount)` : ""}. Re-importing the same days replaces them.`;
  });
}

function parseDay(v: string): string | null {
  const s = (v ?? "").trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s); // DD/MM/YYYY, as Indian exports use
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

/** Owner only: moves the person's students to someone else, then deletes the employee. */
export async function deleteMemberAction(memberId: string, moveToId: string): Promise<ActionState> {
  const { me, db } = await requirePerm("team.manage");
  return run(async () => {
    if (!uuid(memberId) || !uuid(moveToId)) throw new ActionError("Pick who takes their students");
    const r = await deleteMember(db, me, memberId, moveToId);
    revalidatePath("/employees");
    revalidatePath("/teams");
    return `${r.name} deleted. ${r.leads} student${r.leads === 1 ? "" : "s"}${r.sessions ? ` and ${r.sessions} session${r.sessions === 1 ? "" : "s"}` : ""} moved to ${r.to}.`;
  });
}
