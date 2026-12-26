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
