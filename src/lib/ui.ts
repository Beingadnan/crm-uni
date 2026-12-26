/** Colours for stages, people and sources, so the same thing always looks the same everywhere. */

/** Stage key to a hue (oklch). Pipeline stages run blue → violet → indigo → amber → green; outcomes are grey or red. */
const STAGE_HUE: Record<string, [number, number]> = {
  new_enquiry: [250, 0.13],
  assigned: [235, 0.13],
  contact_attempted: [65, 0.15],
  contacted: [200, 0.12],
  interested: [290, 0.15],
  counselling_scheduled: [300, 0.14],
  counselling_completed: [310, 0.13],
  application_started: [270, 0.15],
  application_submitted: [262, 0.17],
  documents_pending: [45, 0.15],
  documents_verified: [175, 0.12],
  admission_fee_pending: [80, 0.15],
  admitted: [155, 0.15],
  enrolled: [145, 0.17],
  future_intake: [215, 0.08],
};
const TONE_HUE: Record<string, [number, number]> = {
  info: [250, 0.13],
  warn: [65, 0.15],
  good: [155, 0.14],
  best: [145, 0.17],
  bad: [25, 0.18],
  neutral: [258, 0.02],
};

export function stageHue(key: string, tone = "neutral"): [number, number] {
  return STAGE_HUE[key] ?? TONE_HUE[tone] ?? TONE_HUE.neutral;
}

/** CSS colour for a stage dot / bar. */
export function stageColor(key: string, tone = "neutral") {
  const [h, c] = stageHue(key, tone);
  return `oklch(0.62 ${c} ${h})`;
}

/** Inline style for a stage pill that works in light and dark. */
export function stagePillStyle(key: string, tone = "neutral") {
  const [h, c] = stageHue(key, tone);
  return {
    "--pill-fg": `oklch(0.5 ${c} ${h})`,
    "--pill-fg-dark": `oklch(0.82 ${c * 0.8} ${h})`,
    "--pill-bg": `oklch(0.62 ${c} ${h} / 0.12)`,
    "--pill-dot": `oklch(0.62 ${c} ${h})`,
  } as React.CSSProperties;
}

const AVATAR_HUES = [262, 300, 200, 160, 30, 80, 340, 230, 130, 15];

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function avatarHue(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_HUES[h % AVATAR_HUES.length];
}
