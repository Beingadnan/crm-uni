import type { Status } from "../db/schema.ts";

/**
 * After "Spoke": the few things a student usually says at this stage, each one already knowing
 * the stage it moves to and when to call next. Built from the stage's flags and the active stages,
 * so the choices change as the student moves on instead of the same list every time.
 */
export type Reply = {
  key: string;
  label: string;
  /** Stage after saving. */
  to: string;
  /** Next follow-up, India time: days ahead and the hour. Null when the stage closes. */
  follow: { days: number; hour: number } | null;
  /** What to write, shown in the note box. */
  hint: string;
  tone?: "good" | "bad";
};

type S = Pick<Status, "key" | "kind" | "active" | "sort" | "isContacted" | "isQualified" | "isApplied" | "isClosed" | "needsFollowUp">;

export function replyOptions(current: S, stages: S[]): Reply[] {
  const has = (k: string) => stages.some((s) => s.key === k && s.active);
  const stay = current.isContacted && !current.isClosed ? current.key : "contacted";
  const out: Reply[] = [];
  const add = (r: Reply) => {
    if (has(r.to) && !out.some((x) => x.key === r.key)) out.push(r);
  };
  const callBack: Reply = { key: "call_back", label: "Call back later", to: stay, follow: { days: 1, hour: 11 }, hint: "When they asked you to call back, and why" };
  const parents: Reply = { key: "parents", label: "Will discuss with family", to: stay, follow: { days: 2, hour: 18 }, hint: "Who decides, and what they want to know" };
  const later: Reply = { key: "later", label: "Wants a later intake", to: "future_intake", follow: { days: 30, hour: 11 }, hint: "Which intake, and the course" };
  const no: Reply = { key: "not_interested", label: "Not interested", to: "not_interested", follow: null, hint: "Why they said no", tone: "bad" };
  const notEligible: Reply = { key: "not_eligible", label: "Not eligible", to: "not_eligible", follow: null, hint: "What they are missing", tone: "bad" };

  if (current.key === "future_intake") {
    add({ key: "interested_now", label: "Interested now", to: "interested", follow: { days: 1, hour: 11 }, hint: "Course, university and when they want to start", tone: "good" });
    add({ ...later, label: "Still later" });
    add(no);
    return out;
  }
  if (current.isApplied) {
    add({ key: "progress", label: "Shared an update", to: stay, follow: { days: 2, hour: 11 }, hint: "What is done and what is still pending" });
    add(callBack);
    add({ key: "lost", label: "Dropped out", to: "lost", follow: null, hint: "Why they stopped", tone: "bad" });
    return out;
  }
  if (!current.isQualified) {
    // First real talk.
    add({ key: "interested", label: "Interested", to: "interested", follow: { days: 1, hour: 11 }, hint: "Course, university, budget and when they want to start", tone: "good" });
    add(callBack);
    add(parents);
    add(later);
    add(no);
    add(notEligible);
    return out;
  }
  // Interested or counselled: get them to apply.
  if (current.key !== "counselling_completed") add({ key: "details_shared", label: "Shared fees and details", to: "counselling_completed", follow: { days: 2, hour: 11 }, hint: "Which fees you shared, from the university's own page, and their reaction", tone: "good" });
  add({ key: "ready", label: "Ready to apply", to: "application_started", follow: { days: 1, hour: 11 }, hint: "Course and university they are applying to", tone: "good" });
  add({ ...parents, label: "Thinking / family" });
  add(callBack);
  add(later);
  add(no);
  return out;
}

/** Every call needs a short note before it saves, so the next person knows what happened. */
export const NOTE_REQUIRED = new Set(["not_answered", "busy", "switched_off", "wrong_number", "junk", "spoke"]);
export const MIN_NOTE = 5;

/** One-tap notes for calls where nobody really talked; the counsellor can still edit them. */
export const QUICK_NOTES: Record<string, string[]> = {
  not_answered: ["Rang, no answer", "No answer, sent a WhatsApp", "Call got cut"],
  busy: ["Busy, asked to call later", "Line busy"],
  switched_off: ["Phone switched off", "Out of network"],
  wrong_number: ["Wrong number", "Says they never enquired"],
  junk: ["Fake enquiry", "Not looking for a course", "Spam"],
};
