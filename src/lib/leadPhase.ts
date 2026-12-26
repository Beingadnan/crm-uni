import type { Lead, Status } from "../db/schema.ts";

/**
 * Where a student is, for laying out their page. Worked out from the stage's flags, not its key,
 * so stages an owner adds in Settings land in the right place.
 */
export type Phase = "reach" | "counsel" | "apply" | "admitted" | "enrolled" | "later" | "closed";

type StageFlags = Pick<Status, "kind" | "isContacted" | "isApplied" | "isAdmitted" | "isEnrolled" | "isClosed" | "needsFollowUp">;

export function phaseOf(s: StageFlags, hasApplication = false, nextIsApplied = false): Phase {
  if (s.isEnrolled) return "enrolled";
  if (s.isAdmitted) return "admitted";
  if (s.isClosed) return "closed";
  if (s.kind !== "pipeline" && s.needsFollowUp) return "later";
  // An application on file means the work is the application, even before the stage says so.
  // The stage just before "applied" (Application Started) is application work too.
  if (s.isApplied || (s.isContacted && (hasApplication || nextIsApplied))) return "apply";
  if (s.isContacted) return "counsel";
  return "reach";
}

export const PHASE_LABEL: Record<Phase, string> = {
  reach: "Reach the student",
  counsel: "Counselling",
  apply: "Application",
  admitted: "Admitted",
  enrolled: "Enrolled",
  later: "Call back later",
  closed: "Closed",
};

/** Chasing a call only makes sense before the application. */
export const isCalling = (p: Phase) => p === "reach" || p === "counsel" || p === "later";

/** Profile facts a counsellor should find out while counselling; the ones still empty. */
export function missingFacts(l: Pick<Lead, "course" | "qualification" | "intake" | "city" | "email">) {
  const out: string[] = [];
  if (!l.course) out.push("Course they want");
  if (!l.qualification) out.push("Highest qualification");
  if (!l.intake) out.push("When they want to start");
  if (!l.city) out.push("City");
  if (!l.email) out.push("Email");
  return out;
}

/** The next active pipeline stage after this one, if any. */
export function nextStage<T extends Pick<Status, "key" | "kind" | "active" | "sort">>(stages: T[], current: Pick<Status, "key">) {
  const pipe = stages.filter((s) => s.kind === "pipeline" && s.active).sort((a, b) => a.sort - b.sort);
  const i = pipe.findIndex((s) => s.key === current.key);
  return i >= 0 ? pipe[i + 1] : undefined;
}
