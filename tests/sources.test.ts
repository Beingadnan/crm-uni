import assert from "node:assert/strict";
import { test } from "node:test";
import { sourceFromText } from "../src/lib/sources.ts";

test("a Source cell in an uploaded file maps to the CRM's sources", () => {
  const cases: [string, string | null][] = [
    ["Facebook", "meta"],
    ["Instagram Ads", "meta"],
    ["meta", "meta"],
    ["Meta Ads", "meta"],
    ["Google Ads", "google_ads"],
    ["google", "google_ads"],
    ["Google Lead Form", "google_lead_form"],
    ["Website", "website"],
    ["Organic", "website"],
    ["Walk-in", "walk_in"],
    ["walk_in", "walk_in"],
    ["Referral", "referral"],
    ["Referred by a friend", "referral"],
    ["Partner", "partner"],
    ["WhatsApp", "whatsapp"],
    ["Phone call", "phone"],
    ["Shiksha", "portal"],
    ["Landing page", "landing_page"],
    ["", null],
    ["Newspaper ad", null],
  ];
  for (const [text, want] of cases) assert.equal(sourceFromText(text), want, text);
});
