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
