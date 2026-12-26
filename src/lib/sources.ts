import type { LeadSource } from "../db/schema.ts";

export const SOURCE_LABEL: Record<LeadSource, string> = {
  meta: "Meta Ads",
  google_ads: "Google Ads (website)",
  google_lead_form: "Google Ads lead form",
  website: "Website (free)",
  landing_page: "Landing page",
  whatsapp: "WhatsApp",
  phone: "Phone call",
  walk_in: "Walk-in",
  portal: "Education portal",
  referral: "Referral",
  partner: "Partner",
  import: "Imported",
  manual: "Added by hand",
  other: "Other",
};

/**
 * Reads a Source cell from an uploaded file ("Facebook", "Google Ads", "Walk in", "meta"…) as one
 * of the CRM's sources. Returns null for anything it can't place, so the caller keeps its default.
 */
export function sourceFromText(text: string | null | undefined): LeadSource | null {
  const t = (text ?? "").trim().toLowerCase().replace(/[_\-]+/g, " ").replace(/\s+/g, " ");
  if (!t) return null;
  for (const [k, label] of Object.entries(SOURCE_LABEL) as [LeadSource, string][]) {
    if (t === k.replace(/_/g, " ") || t === label.toLowerCase()) return k;
  }
  const has = (...words: string[]) => words.some((w) => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(t));
  if (has("google lead form", "google form", "lead form", "gform")) return "google_lead_form";
  if (has("facebook", "fb", "instagram", "insta", "ig", "meta")) return "meta";
  if (has("google", "adwords", "gads", "ppc", "youtube")) return "google_ads";
  if (has("landing page", "landing", "lp")) return "landing_page";
  if (has("whatsapp", "wa")) return "whatsapp";
  if (has("walk in", "walkin", "office", "visit")) return "walk_in";
  if (has("referral", "refer", "referred", "reference")) return "referral";
  if (has("partner", "agent", "associate", "consultant")) return "partner";
  if (has("portal", "shiksha", "collegedunia", "collegedekho", "careers360", "justdial")) return "portal";
  if (has("phone", "call", "calling", "inbound", "ivr")) return "phone";
  if (has("website", "web", "site", "organic", "seo")) return "website";
  return null;
}
