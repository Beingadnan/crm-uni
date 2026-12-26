const TZ = "Asia/Kolkata";

const time = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true });
const dayTime = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
const day = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });
const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

export function fmtDay(d: Date | null | undefined) {
  return d ? day.format(d) : "";
}

/** "Today 3:30 pm", "Tomorrow 10:00 am", or "24 Dec, 10:00 am". */
export function fmtWhen(d: Date | null | undefined, now = new Date()) {
  if (!d) return "";
  const a = ymd.format(d);
  if (a === ymd.format(now)) return `Today ${time.format(d)}`;
  if (a === ymd.format(new Date(now.getTime() + 86_400_000))) return `Tomorrow ${time.format(d)}`;
  if (a === ymd.format(new Date(now.getTime() - 86_400_000))) return `Yesterday ${time.format(d)}`;
  return dayTime.format(d);
}

/** "5 min ago", "3 h ago", "2 days ago". */
export function fmtAgo(d: Date | null | undefined, now = new Date()) {
  if (!d) return "";
  const m = Math.round((now.getTime() - d.getTime()) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const dd = Math.round(h / 24);
  return `${dd} day${dd === 1 ? "" : "s"} ago`;
}

/** Value for <input type="datetime-local"> in India time. */
export function toLocalInput(d: Date) {
  const s = new Date(d.getTime() + 330 * 60_000).toISOString();
  return s.slice(0, 16);
}

/** Parses <input type="datetime-local"> as India time. */
export function fromLocalInput(v: string | null | undefined): Date | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const d = new Date(`${v}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const OUTCOME_LABEL = {
  not_answered: "Not answered",
  busy: "Busy",
  switched_off: "Switched off",
  wrong_number: "Wrong number",
  junk: "Junk",
  spoke: "Spoke",
} as const;

export function whatsappLink(phone: string | null, text: string) {
  if (!phone) return null;
  return `https://wa.me/91${phone}?text=${encodeURIComponent(text)}`;
}

export function fillTemplate(t: string, v: Record<string, string | null | undefined>) {
  return t.replace(/\{(\w+)\}/g, (_, k: string) => v[k] || (k === "course" ? "an online degree" : ""));
}

export const PRIORITY_LABEL = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" } as const;

/** A number hidden from this person: digits replaced by X except the first 2 and last 3. */
export const isMaskedPhone = (p: string | null | undefined) => !!p && p.includes("X");

export function formatPhoneSafe(p: string | null | undefined) {
  return p ? `+91 ${p.slice(0, 5)} ${p.slice(5)}` : "";
}

const IST_MS = 330 * 60_000;
/** 11 am India time, `days` days from today. */
export function istElevenIn(days: number, now: Date) {
  const ist = new Date(now.getTime() + IST_MS);
  const at = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + days, 11, 0) - IST_MS;
  return new Date(at);
}

export function snoozeTime(preset: "2h" | "tomorrow" | "week", now: Date) {
  if (preset === "2h") return new Date(now.getTime() + 2 * 3_600_000);
  return istElevenIn(preset === "tomorrow" ? 1 : 7, now);
}

/** Where a notification without a student opens. */
export const noteHref = (n: { leadId: string | null; type: string }) =>
  n.leadId ? `/leads/${n.leadId}` : n.type === "idle" || n.type === "daily_summary" ? "/team-today" : "/notifications";

/** Call panel choices, saved with the call. */
export const INTEREST_LEVELS = ["Highly interested", "Interested", "Needs more information", "Not sure", "Not interested"] as const;
export const NEXT_ACTIONS = ["Call again", "Send WhatsApp", "Send email", "Request documents", "Share course details", "Share university details", "Schedule counselling", "Wait for student", "Close lead"] as const;
