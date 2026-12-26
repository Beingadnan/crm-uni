import { z } from "zod";
import type { DB } from "../db/index.ts";
import { auditLog, imports, sourceEnum, statuses, teamMembers } from "../db/schema.ts";
import { intakeLead } from "./intake.ts";
import { can, type Actor } from "./permissions.ts";
import { getSettings } from "./settings.ts";
import { sourceFromText } from "./sources.ts";

const uuid = (v: string) => z.uuid().safeParse(v).success;

/**
 * Brings uploaded rows in as students (the Import page uses this). Rows keyed by field: name, phone,
 * source, owner… Students already in the CRM become repeat enquiries. Records the import and audits it.
 * The caller checks the "leads.import" permission.
 */
export async function importRows(
  db: DB,
  me: Actor,
  input: { filename: string; rows: Record<string, string>[]; assign: string; source: string },
): Promise<{ total: number; created: number; repeats: number; failed: { row: number; error: string }[] }> {
  const rows = { data: input.rows };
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
  await db.insert(auditLog).values({ actorId: me.id, action: "import", entity: "lead", entityId: null, data: { rows: rows.data.length, created, repeats, failed: failed.length } });
  return { total: rows.data.length, created, repeats, failed: failed.slice(0, 100) };
}
