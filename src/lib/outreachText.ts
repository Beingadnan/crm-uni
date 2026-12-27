// Template text helpers shared by the editor (browser) and the sender (server). No database here.

export type ChannelKey = "email" | "whatsapp" | "sms" | "voice";

export const CHANNELS: Record<ChannelKey, { label: string; short: string; hint: string; cost: string; quietHours: boolean }> = {
  email: {
    label: "Email",
    short: "Email",
    hint: "Longer messages with a subject line. Every email gets an unsubscribe link.",
    cost: "Free up to 3,000 emails a month on Resend's free plan, then from $20 a month.",
    quietHours: false,
  },
  whatsapp: {
    label: "WhatsApp",
    short: "WhatsApp",
    hint: "Short and personal. Meta must approve the template before it can be sent.",
    cost: "Meta charges about ₹0.86 + GST for each delivered marketing message.",
    quietHours: true,
  },
  sms: {
    label: "SMS",
    short: "SMS",
    hint: "Needs DLT registration. Promotional SMS can't reach DND numbers.",
    cost: "Price depends on the SMS provider plan (after DLT registration).",
    quietHours: true,
  },
  voice: {
    label: "Voice call",
    short: "Voice",
    hint: "A recorded message read to the student. Keep it under 30 seconds.",
    cost: "Price depends on the voice provider, usually per minute.",
    quietHours: true,
  },
};

/** What a template can say about a student. `{{name}}` is the first name. */
export const VARIABLES = [
  { key: "name", label: "First name", sample: "Riya" },
  { key: "full_name", label: "Full name", sample: "Riya Sharma" },
  { key: "course", label: "Course", sample: "Online MBA" },
  { key: "university", label: "University", sample: "Amity University Online" },
  { key: "city", label: "City", sample: "Ranchi" },
  { key: "counsellor", label: "Counsellor", sample: "Shadmaan" },
] as const;
export type VarKey = (typeof VARIABLES)[number]["key"];
export type Vars = Partial<Record<VarKey, string | null>>;

export const SAMPLE_VARS: Vars = Object.fromEntries(VARIABLES.map((v) => [v.key, v.sample]));

const TOKEN = /\{\{\s*([a-z_]+)\s*(?:\|\s*([^}]*?)\s*)?\}\}/g;

/** Fills {{name}} and {{course|your course}} (the part after | is used when the student has no value). */
export function renderText(text: string, vars: Vars): string {
  return text.replace(TOKEN, (_, key: string, fallback?: string) => {
    const v = vars[key as VarKey];
    return (v && String(v).trim()) || fallback || "";
  });
}

/** Variables used in a text that the CRM doesn't know, so the editor can warn before saving. */
export function unknownVars(text: string): string[] {
  const known = new Set<string>(VARIABLES.map((v) => v.key));
  const out = new Set<string>();
  for (const m of text.matchAll(TOKEN)) if (!known.has(m[1])) out.add(m[1]);
  return [...out];
}

/** Variables used without a fallback: a student missing that detail gets a gap in the message. */
export function varsWithoutFallback(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(TOKEN)) if (!m[2] && m[1] !== "name" && m[1] !== "full_name") out.add(m[1]);
  return [...out];
}

const GSM = /^[\n\r A-Za-z0-9@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà^{}\\[~\]|€]*$/;

/** How many SMS parts a message takes (operators bill per part). */
export function smsParts(text: string): { parts: number; chars: number; unicode: boolean } {
  const unicode = !GSM.test(text);
  const chars = [...text].length;
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  return { parts: chars === 0 ? 0 : chars <= single ? 1 : Math.ceil(chars / multi), chars, unicode };
}

/** Rough read-aloud time for a voice script, at about 2.3 words a second. */
export function voiceSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.round(words / 2.3);
}

/** WhatsApp, SMS and voice don't go out between 9 pm and 9 am India time (TRAI rule for promotions, and courtesy). */
export function inQuietHours(channel: ChannelKey, now: Date): boolean {
  if (!CHANNELS[channel].quietHours) return false;
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(now));
  return h >= 21 || h < 9;
}

export const LIMITS = { name: 120, subject: 160, body: { email: 5000, whatsapp: 1024, sms: 640, voice: 1200 } as Record<ChannelKey, number> };

/** Above this many students, sending asks you to type the number to confirm. */
export const BIG_SEND = 500;

export const UNSUBSCRIBE_LINE = "You are getting this because you enquired with Success Mentorix. Don't want these emails? Unsubscribe:";
