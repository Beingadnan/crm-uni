import { sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";

const rows = <T,>(r: unknown) => (r as { rows: T[] }).rows;
const who = (owners: "all" | string[], col: ReturnType<typeof sql>) =>
  owners === "all" ? sql`true` : owners.length ? sql`${col} in (${sql.join(owners.map((o) => sql`${o}::uuid`), sql`, `)})` : sql`false`;

/** Call attempts and real conversations in the period. Attempts are not conversations. */
export async function callingSummary(db: DB, owners: "all" | string[], r: { from: Date; to: Date }) {
  const [x] = rows<Record<string, number>>(
    await db.execute(sql`
      select count(*)::int as attempts,
        count(*) filter (where a.outcome = 'spoke')::int as spoke,
        count(*) filter (where a.outcome = 'not_answered')::int as no_answer,
        count(*) filter (where a.outcome = 'busy')::int as busy,
        count(*) filter (where a.outcome = 'switched_off')::int as switched_off,
        count(*) filter (where a.outcome = 'wrong_number')::int as wrong,
        count(distinct a.lead_id)::int as students,
        (select count(*) from help_requests h where h.created_at >= ${r.from} and h.created_at < ${r.to} and ${who(owners, sql`h.requester_id`)})::int as help
      from activities a where a.type = 'call' and a.created_at >= ${r.from} and a.created_at < ${r.to} and ${who(owners, sql`a.actor_id`)}`),
  );
  return x;
}

/** Open leads by how long they have sat in their current stage (now, not the period). */
export async function leadAgeing(db: DB, owners: "all" | string[]) {
  const [x] = rows<Record<string, number>>(
    await db.execute(sql`
      with o as (select extract(epoch from now() - coalesce(l.stage_changed_at, l.created_at)) / 86400 as d
                 from leads l join statuses s on s.key = l.status_key where not s.is_closed and ${who(owners, sql`l.owner_id`)})
      select count(*) filter (where d < 1)::int as d0, count(*) filter (where d >= 1 and d < 4)::int as d1,
        count(*) filter (where d >= 4 and d < 8)::int as d4, count(*) filter (where d >= 8 and d < 16)::int as d8,
        count(*) filter (where d >= 16 and d < 31)::int as d16, count(*) filter (where d >= 31)::int as d31 from o`),
  );
  return x;
}

/** One row per team: what its people achieved in the period, and what is overdue now. */
export async function teamComparison(db: DB, r: { from: Date; to: Date }) {
  return rows<{ id: string; name: string; people: number; assigned: number; contacted: number; applied: number; admitted: number; overdue: number; tasks_late: number }>(
    await db.execute(sql`
      select t.id, t.name,
        (select count(*) from team_members m where m.team_id = t.id and m.active and m.deleted_at is null)::int as people,
        (select count(*) from leads l join team_members m on m.id = l.owner_id where m.team_id = t.id and l.assigned_at >= ${r.from} and l.assigned_at < ${r.to})::int as assigned,
        (select count(*) from leads l join team_members m on m.id = l.owner_id join statuses s on s.key = l.status_key where m.team_id = t.id and l.assigned_at >= ${r.from} and l.assigned_at < ${r.to} and s.is_contacted)::int as contacted,
        (select count(*) from leads l join team_members m on m.id = l.owner_id join statuses s on s.key = l.status_key where m.team_id = t.id and s.is_applied and l.stage_changed_at >= ${r.from} and l.stage_changed_at < ${r.to})::int as applied,
        (select count(*) from leads l join team_members m on m.id = l.owner_id join statuses s on s.key = l.status_key where m.team_id = t.id and s.is_admitted and l.stage_changed_at >= ${r.from} and l.stage_changed_at < ${r.to})::int as admitted,
        (select count(*) from leads l join team_members m on m.id = l.owner_id join statuses s on s.key = l.status_key where m.team_id = t.id and not s.is_closed and l.next_follow_up_at < now() - interval '15 minutes')::int as overdue,
        (select count(*) from tasks k join team_members m on m.id = k.assignee_id where m.team_id = t.id and k.status in ('open','in_progress','waiting','blocked') and k.due_at < now())::int as tasks_late
      from teams t order by t.name`),
  );
}

/** Applications started, submitted and decided in the period, by university. */
export async function applicationSummary(db: DB, owners: "all" | string[], r: { from: Date; to: Date }) {
  return rows<{ university: string; created: number; submitted: number; offers: number; rejected: number; open: number }>(
    await db.execute(sql`
      select a.university,
        count(*) filter (where a.created_at >= ${r.from} and a.created_at < ${r.to})::int as created,
        count(*) filter (where a.submitted_at >= ${r.from} and a.submitted_at < ${r.to})::int as submitted,
        count(*) filter (where a.status = 'accepted' and a.decided_at >= ${r.from} and a.decided_at < ${r.to})::int as offers,
        count(*) filter (where a.status = 'rejected' and a.decided_at >= ${r.from} and a.decided_at < ${r.to})::int as rejected,
        count(*) filter (where a.status in ('draft','ready','submitted','under_review','info_requested','on_hold'))::int as open
      from applications a join leads l on l.id = a.lead_id where ${who(owners, sql`l.owner_id`)}
      group by a.university order by created desc, a.university limit 20`),
  );
}

/** Tasks created and finished in the period; finished on time = done before the due time. */
export async function taskSummary(db: DB, owners: "all" | string[], r: { from: Date; to: Date }) {
  const [x] = rows<Record<string, number>>(
    await db.execute(sql`
      select count(*) filter (where k.created_at >= ${r.from} and k.created_at < ${r.to})::int as created,
        count(*) filter (where k.status = 'done' and k.done_at >= ${r.from} and k.done_at < ${r.to})::int as done,
        count(*) filter (where k.status = 'done' and k.done_at >= ${r.from} and k.done_at < ${r.to} and k.done_at <= k.due_at)::int as on_time,
        count(*) filter (where k.status in ('open','in_progress','waiting','blocked') and k.due_at < now())::int as overdue,
        count(*) filter (where k.status = 'blocked')::int as blocked
      from tasks k where ${who(owners, sql`k.assignee_id`)}`),
  );
  return x;
}

/** Partner results and commission money. Approved is not paid; rejected and cancelled are not owed. */
export async function partnerFinance(db: DB, r: { from: Date; to: Date }) {
  const partners = rows<{ id: string; name: string; referred: number; applied: number; admitted: number; pending: number; approved: number; paid: number }>(
    await db.execute(sql`
      select p.id, coalesce(p.company, p.name) as name,
        (select count(*) from leads l where l.partner_id = p.id and l.created_at >= ${r.from} and l.created_at < ${r.to})::int as referred,
        (select count(*) from leads l join statuses s on s.key = l.status_key where l.partner_id = p.id and s.is_applied and l.created_at >= ${r.from} and l.created_at < ${r.to})::int as applied,
        (select count(*) from leads l join statuses s on s.key = l.status_key where l.partner_id = p.id and s.is_admitted and l.created_at >= ${r.from} and l.created_at < ${r.to})::int as admitted,
        (select coalesce(sum(o.amount_paise), 0) from partner_payouts o where o.partner_id = p.id and o.status = 'pending')::bigint as pending,
        (select coalesce(sum(o.amount_paise), 0) from partner_payouts o where o.partner_id = p.id and o.status = 'approved')::bigint as approved,
        (select coalesce(sum(x.amount_paise), 0) from partner_payments x where x.partner_id = p.id and x.status = 'paid' and x.paid_on >= (${r.from}::timestamptz at time zone 'Asia/Kolkata')::date and x.paid_on < (${r.to}::timestamptz at time zone 'Asia/Kolkata')::date)::bigint as paid
      from partners p order by referred desc, name limit 30`),
  ).map((p) => ({ ...p, pending: Number(p.pending), approved: Number(p.approved), paid: Number(p.paid) }));
  const [money] = rows<Record<string, string>>(
    await db.execute(sql`
      select (select coalesce(sum(amount_paise), 0) from partner_payouts where status = 'pending') as pending,
        (select coalesce(sum(o.amount_paise), 0) - coalesce((select sum(x.amount_paise) from partner_payments x join partner_payouts y on y.id = x.payout_id where y.status = 'approved' and x.status = 'paid'), 0) from partner_payouts o where o.status = 'approved') as outstanding,
        (select count(*) from partner_payments where status = 'failed' and created_at >= ${r.from} and created_at < ${r.to}) as failed`),
  );
  return { partners, pending: Number(money.pending), outstanding: Number(money.outstanding), failed: Number(money.failed) };
}
