import type { TeamMember } from "../db/schema.ts";
import { hhmm, istAt, istDate, onShift } from "./time.ts";

type Who = Pick<TeamMember, "signedInAt" | "workStart" | "workEnd" | "workDays">;

/**
 * Signed in for today: a sign-in lasts until the end of that day's shift (6 pm by default), and
 * never past midnight, so everyone signs in again each morning. A sign-in after the shift ended
 * lets them work until midnight but gets no leads (they are off shift).
 */
export function isSignedIn(m: Who, now: Date): boolean {
  if (!m.signedInAt || m.signedInAt > now) return false;
  if (istDate(m.signedInAt) !== istDate(now)) return false;
  const end = istAt(now, hhmm(m.workEnd));
  return !(m.signedInAt < end && now >= end);
}

/** Can get new leads right now: signed in for today and inside their working hours. */
export function isOnline(m: Who, now: Date): boolean {
  return isSignedIn(m, now) && onShift(m, now);
}

/**
 * Who gets signed out when their shift ends: people who receive leads. The owner and admins stay
 * signed in so they can watch the team after hours.
 */
export function endsWithShift(m: Pick<TeamMember, "receivesLeads" | "role">): boolean {
  return m.receivesLeads && m.role !== "super_admin" && m.role !== "admin";
}
