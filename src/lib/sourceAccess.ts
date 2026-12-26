import type { Activity, Lead } from "../db/schema.ts";
import { can, type Actor } from "./permissions.ts";

/**
 * Where a lead came from (source, campaign, ad, UTM, spend) is for the owner only by default.
 * Pages pass leads through this before rendering or sending them to the browser.
 */
export const seesSource = (a: Actor) => can(a, "leads.view_source");

export function redactLead<T extends Lead>(lead: T, allowed: boolean): T {
  if (allowed) return lead;
  return { ...lead, source: "other", sourceDetail: null, campaign: null, adSet: null, adName: null, formName: null, page: null, externalId: null, tracking: {} };
}

/** Enquiry events name the source; others see only that an enquiry came in. */
export function redactActivity<T extends Pick<Activity, "type" | "body" | "meta">>(a: T, allowed: boolean): T {
  if (allowed || (a.type !== "created" && a.type !== "re_enquiry")) return a;
  const reopened = a.type === "re_enquiry" && (a.meta as { reopened?: boolean })?.reopened;
  return { ...a, body: reopened ? "Reopened by the new enquiry" : null, meta: {} };
}

/**
 * Phone numbers are for people with leads.view_phone (owner and admins by default). Everyone else
 * gets them hidden on the server, so the numbers never reach their browser; pressing Call or
 * WhatsApp fetches one number at a time and is logged (revealPhoneAction).
 */
export const seesPhone = (a: Actor) => can(a, "leads.view_phone");
export const maskDigits = (p: string | null | undefined) => (p ? (p.length >= 6 ? `${p.slice(0, 2)}${"X".repeat(p.length - 5)}${p.slice(-3)}` : "X".repeat(p.length)) : (p ?? null));

export function maskLead<T extends Partial<Pick<Lead, "phone" | "whatsapp" | "parentPhone" | "phoneRaw">>>(lead: T, allowed: boolean): T {
  if (allowed) return lead;
  return {
    ...lead,
    ...("phone" in lead ? { phone: maskDigits(lead.phone) } : {}),
    ...("whatsapp" in lead ? { whatsapp: maskDigits(lead.whatsapp) } : {}),
    ...("parentPhone" in lead ? { parentPhone: maskDigits(lead.parentPhone) } : {}),
    ...("phoneRaw" in lead ? { phoneRaw: lead.phoneRaw ? "Hidden" : null } : {}),
  };
}

const PHONE_KEYS = ["phone", "whatsapp", "parentPhone", "phoneRaw"];
/** Edit history keeps old values; hide old numbers the same way. */
export function maskActivity<T extends Pick<Activity, "type" | "meta">>(a: T, allowed: boolean): T {
  if (allowed || a.type !== "edited") return a;
  const before = (a.meta as { before?: Record<string, unknown> })?.before;
  if (!before) return a;
  return { ...a, meta: { ...a.meta, before: Object.fromEntries(Object.entries(before).map(([k, v]) => [k, PHONE_KEYS.includes(k) && typeof v === "string" ? maskDigits(v) : v])) } };
}
