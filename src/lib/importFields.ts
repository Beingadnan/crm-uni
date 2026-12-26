/** Fields an uploaded sheet can fill, with the column names each one is recognised by (lower case). */
export const IMPORT_FIELDS = [
  ["name", "Name", ["name", "full name", "full_name", "student name"]],
  ["phone", "Mobile", ["phone", "mobile", "phone number", "phone_number", "mobile number", "contact"]],
  ["whatsapp", "WhatsApp number", ["whatsapp", "whatsapp number"]],
  ["email", "Email", ["email", "email address", "e-mail"]],
  ["city", "City", ["city"]],
  ["state", "State", ["state"]],
  ["qualification", "Qualification", ["qualification", "education", "highest qualification"]],
  ["course", "Course", ["course", "programme", "program", "course name"]],
  ["university", "University", ["university"]],
  ["intake", "Admission session", ["intake", "session", "start", "admission session"]],
  ["source", "Source", ["source", "lead source", "lead_source", "platform", "channel", "utm_source"]],
  ["campaign", "Campaign", ["campaign", "campaign name", "campaign_name"]],
  ["adset", "Ad set", ["ad set", "adset", "adset_name", "ad set name"]],
  ["ad", "Ad", ["ad", "ad name", "ad_name"]],
  ["status", "Stage or status", ["status", "lead status", "stage"]],
  ["owner", "Counsellor (name or email)", ["owner", "assigned to", "counsellor", "assigned"]],
  ["received", "Received date", ["received", "date", "created", "created_time", "received at"]],
  ["notes", "Notes", ["notes", "note", "remarks", "comments"]],
  ["campus", "Campus or mode", ["campus", "mode", "study mode"]],
  ["parentName", "Parent or guardian name", ["parent", "parent name", "father name", "guardian", "guardian name"]],
  ["parentPhone", "Parent or guardian mobile", ["parent phone", "parent mobile", "father mobile", "guardian phone", "guardian mobile"]],
  ["parentRelation", "Parent relation", ["relation", "parent relation"]],
] as const;

/** Matches each column header to a field, the way the Import page does before the user adjusts it. */
export function guessColumns(headers: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, , names] of IMPORT_FIELDS) {
    const hit = headers.find((h) => (names as readonly string[]).includes(h.trim().toLowerCase()));
    if (hit) out[key] = hit;
  }
  return out;
}
