import { sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import type { Role } from "../db/schema.ts";

export type EmployeeRow = {
  id: string;
  name: string;
  role: Role;
  team: string | null;
  assigned: number;
  contacted: number;
  calls: number;
  spoke: number;
  followups: number;
  missed: number;
  applied: number;
  admitted: number;
  late: number;
  first_min: number | null;
};

/** Per-person activity and results for a period, limited to the people the viewer looks after. */
export async function employeeReport(db: DB, owners: "all" | string[], r: { from: Date; to: Date }, teamId = ""): Promise<EmployeeRow[]> {
  if (owners !== "all" && owners.length === 0) return [];
  const who = owners === "all" ? sql`true` : sql`m.id in (${sql.join(owners.map((o) => sql`${o}::uuid`), sql`, `)})`;
  const res = await db.execute(sql`
    select m.id, m.name, m.role, t.name as team,
      (select count(*) from leads l where l.owner_id = m.id and l.assigned_at >= ${r.from} and l.assigned_at < ${r.to})::int as assigned,
      (select count(*) from leads l join statuses s on s.key = l.status_key where l.owner_id = m.id and l.assigned_at >= ${r.from} and l.assigned_at < ${r.to} and s.is_contacted)::int as contacted,
      (select count(*) from activities a where a.actor_id = m.id and a.type = 'call' and a.created_at >= ${r.from} and a.created_at < ${r.to})::int as calls,
      (select count(*) from activities a where a.actor_id = m.id and a.type = 'call' and a.outcome = 'spoke' and a.created_at >= ${r.from} and a.created_at < ${r.to})::int as spoke,
      (select count(*) from activities a where a.actor_id = m.id and a.type in ('call', 'whatsapp') and a.created_at >= ${r.from} and a.created_at < ${r.to})::int as followups,
      (select count(*) from leads l join statuses s on s.key = l.status_key where l.owner_id = m.id and not s.is_closed and l.next_follow_up_at < now() - interval '15 minutes')::int as missed,
      (select count(*) from leads l join statuses s on s.key = l.status_key where l.owner_id = m.id and s.is_applied and l.stage_changed_at >= ${r.from} and l.stage_changed_at < ${r.to})::int as applied,
      (select count(*) from leads l join statuses s on s.key = l.status_key where l.owner_id = m.id and s.is_admitted and l.stage_changed_at >= ${r.from} and l.stage_changed_at < ${r.to})::int as admitted,
      (select count(*) from leads l where l.owner_id = m.id and l.sla_alerted_at >= ${r.from} and l.sla_alerted_at < ${r.to})::int as late,
      (select percentile_cont(0.5) within group (order by extract(epoch from (fc.first - l.assigned_at)) / 60)
         from leads l join lateral (select min(a.created_at) as first from activities a where a.lead_id = l.id and a.type = 'call') fc on fc.first is not null
         where l.owner_id = m.id and l.assigned_at >= ${r.from} and l.assigned_at < ${r.to}) as first_min
    from team_members m left join teams t on t.id = m.team_id
    where m.active and (m.receives_leads or exists (select 1 from leads l where l.owner_id = m.id)) and ${who}
      ${teamId ? sql`and m.team_id = ${teamId}::uuid` : sql``}
    order by assigned desc, m.name`);
  return (res as unknown as { rows: EmployeeRow[] }).rows;
}

/** One CSV row per person, with the same columns as the Reports table. */
export function employeeReportCsv(rows: EmployeeRow[]) {
  const head = ["Employee", "Role", "Team", "Leads assigned", "Contacted", "Calls made", "Conversations", "Follow-ups done", "Follow-ups overdue now", "Late first calls", "Typical first call (min)", "Applications", "Admissions"];
  const cell = (v: unknown) => {
    const t = String(v ?? "");
    const safe = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = rows.map((x) =>
    [x.name, x.role, x.team, x.assigned, x.contacted, x.calls, x.spoke, x.followups, x.missed, x.late, x.first_min == null ? "" : Math.round(x.first_min), x.applied, x.admitted].map(cell).join(","),
  );
  return [head.join(","), ...lines].join("\r\n");
}

export type AttendanceRow = { id: string; days: number; late: number; avgStartMin: number | null; avgEndMin: number | null; activeHours: number; breakMin: number };

/**
 * Attendance from what people actually did in the CRM: a day counts when they logged anything; the
 * start is their first activity and the end their last. Late = first activity 15+ minutes after
 * their shift start. Breaks come from the status they set.
 */
export async function attendanceReport(db: DB, people: { id: string; workStart: string }[], r: { from: Date; to: Date }): Promise<Map<string, AttendanceRow>> {
  const out = new Map<string, AttendanceRow>();
  if (!people.length) return out;
  const ids = sql.join(people.map((p) => sql`${p.id}::uuid`), sql`, `);
  const res = await db.execute(sql`
    select actor_id as id, (created_at at time zone 'Asia/Kolkata')::date as d,
      extract(epoch from min(created_at at time zone 'Asia/Kolkata')::time) / 60 as first_min,
      extract(epoch from max(created_at at time zone 'Asia/Kolkata')::time) / 60 as last_min
    from activities where actor_id in (${ids}) and created_at >= ${r.from} and created_at < ${r.to}
    group by 1, 2`);
  const brk = await db.execute(sql`
    select member_id as id, sum(extract(epoch from (least(coalesce(ended_at, now()), ${r.to}) - greatest(started_at, ${r.from}))) / 60)::int as mins
    from availability_log where member_id in (${ids}) and status = 'break' and started_at < ${r.to} and coalesce(ended_at, now()) > ${r.from}
    group by 1`);
  const breaks = new Map((brk as unknown as { rows: { id: string; mins: number }[] }).rows.map((x) => [x.id, Number(x.mins) || 0]));
  const days = (res as unknown as { rows: { id: string; first_min: number; last_min: number }[] }).rows;
  for (const p of people) {
    const mine = days.filter((d) => d.id === p.id);
    const [h, m] = p.workStart.split(":").map(Number);
    const start = (h || 0) * 60 + (m || 0);
    const avg = (k: "first_min" | "last_min") => (mine.length ? Math.round(mine.reduce((n, d) => n + Number(d[k]), 0) / mine.length) : null);
    out.set(p.id, {
      id: p.id,
      days: mine.length,
      late: mine.filter((d) => Number(d.first_min) >= start + 15).length,
      avgStartMin: avg("first_min"),
      avgEndMin: avg("last_min"),
      activeHours: Math.round(mine.reduce((n, d) => n + Math.max(0, Number(d.last_min) - Number(d.first_min)), 0) / 6) / 10,
      breakMin: breaks.get(p.id) ?? 0,
    });
  }
  return out;
}

export const clock = (min: number | null) => (min == null ? "–" : `${Math.floor(min / 60) % 12 || 12}:${String(min % 60).padStart(2, "0")} ${min >= 720 ? "pm" : "am"}`);
