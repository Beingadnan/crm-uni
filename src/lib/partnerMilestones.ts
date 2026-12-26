import { and, eq } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { teamMembers, type Status } from "../db/schema.ts";
import { notify } from "./notify.ts";

/** The steps a partner sees. Internal stage names, notes and people stay hidden. */
export const MILESTONES = ["Referral received", "Student contacted", "Counselling", "Application started", "Application submitted", "Documents done", "Admission confirmed"] as const;

/** Which milestone a stage has reached (index into MILESTONES), and a plain status for closed leads. */
export function milestoneOf(s: Pick<Status, "sort" | "kind" | "isContacted" | "isApplied" | "isAdmitted" | "isClosed" | "isJunk" | "key"> | undefined) {
  if (!s) return { step: 0, closed: null as string | null };
  if (s.isAdmitted) return { step: 6, closed: null };
  if (s.kind !== "pipeline") {
    if (s.key === "future_intake") return { step: 2, closed: null };
    return { step: s.isContacted ? 1 : 0, closed: s.isJunk ? "Not valid" : "Not converted" };
  }
  const step = s.sort >= 11 ? 5 : s.sort >= 9 ? 4 : s.sort >= 8 ? 3 : s.sort >= 5 ? 2 : s.isContacted ? 1 : 0;
  return { step, closed: null };
}


/** Tells the partner's logins when their student reaches a new milestone. Nothing internal is shared. */
export async function tellPartner(db: DB, lead: { id: string; name: string; partnerId: string | null }, from: Status, to: Status, now = new Date()) {
  if (!lead.partnerId) return;
  const a = milestoneOf(from);
  const b = milestoneOf(to);
  if (b.step <= a.step && !(b.closed && !a.closed)) return;
  const logins = await db.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.partnerId, lead.partnerId), eq(teamMembers.active, true)));
  if (!logins.length) return;
  await notify(db, logins.map((l) => l.id), { type: "stage_alert", leadId: null, title: `${lead.name}: ${b.closed ? "did not go ahead" : MILESTONES[b.step].toLowerCase()}` }, now);
}
