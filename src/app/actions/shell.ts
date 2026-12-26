"use server";

import { revalidatePath } from "next/cache";
import { and, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import { leads, notifications, statuses } from "@/db/schema";
import { leadScope } from "@/lib/leadActions";
import { normalizePhone } from "@/lib/phone";
import { requireMember } from "@/lib/server/session";
import { maskLead, seesPhone } from "@/lib/sourceAccess";

export type SearchHit = { id: string; ref: number; name: string; phone: string | null; course: string | null; stage: string };

/** Global search over the leads this person may see: name, mobile, email, course, city or #number. */
export async function searchLeads(q: string): Promise<SearchHit[]> {
  const { me, db } = await requireMember({ partner: true });
  const term = q.trim().slice(0, 80);
  if (term.length < 2) return [];
  const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const digits = normalizePhone(term) ?? term.replace(/\D/g, "");
  const scope = await leadScope(db, me);
  const rows = await db
    .select({ id: leads.id, ref: leads.ref, name: leads.name, phone: leads.phone, course: leads.course, stage: statuses.label })
    .from(leads)
    .innerJoin(statuses, eq(statuses.key, leads.statusKey))
    .where(
      and(
        scope,
        or(
          ilike(leads.name, like),
          ilike(leads.email, like),
          ilike(leads.course, like),
          ilike(leads.city, like),
          digits.length >= 4 ? ilike(leads.phone, `%${digits}%`) : undefined,
          /^#?\d{1,7}$/.test(term) ? eq(leads.ref, Number(term.replace("#", ""))) : undefined,
        ),
      ),
    )
    .orderBy(desc(leads.lastEnquiryAt))
    .limit(12);
  return rows.map((r) => maskLead(r, seesPhone(me)));
}

export async function myNotifications() {
  const { me, db } = await requireMember({ partner: true });
  const [list, [{ unread }]] = await Promise.all([
    db.select().from(notifications).where(eq(notifications.memberId, me.id)).orderBy(desc(notifications.createdAt)).limit(30),
    db
      .select({ unread: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.memberId, me.id), isNull(notifications.readAt))),
  ]);
  return { list, unread };
}

export async function markNotificationsRead(id?: string) {
  const { me, db } = await requireMember({ partner: true });
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.memberId, me.id), isNull(notifications.readAt), id ? eq(notifications.id, id) : undefined));
  revalidatePath("/notifications");
}
