import { CalendarClock, MessageSquareText, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Application, Lead, Status } from "@/db/schema";
import { APPLICATION_LABEL } from "@/lib/admissions";
import { fmtAgo, fmtWhen, OUTCOME_LABEL } from "@/lib/format";
import { missingFacts, nextStage, phaseOf, type Phase } from "@/lib/leadPhase";
import { rupees } from "@/lib/server/analytics";
import { stageColor } from "@/lib/ui";
import { cn } from "@/lib/utils";
import { CallLink } from "./CallLink";
import { MoveStageButton } from "./MoveStageButton";

const DEFAULT_ACTION: Record<Phase, string> = {
  reach: "Make the first call",
  counsel: "Find their course and budget, then set the next step",
  apply: "Help them finish the application",
  admitted: "Confirm enrolment",
  enrolled: "Keep in touch until the course starts",
  later: "Call before the next intake opens",
  closed: "Nothing to do unless they come back",
};

type Fact = [label: string, value: React.ReactNode, tone?: "bad" | "good"];

/**
 * The top of a student's page: what to do next for the stage they are at, the few facts that
 * matter for that step, and the one or two buttons that do it.
 */
export function NextStepCard({
  phase,
  lead,
  stage,
  stages,
  app,
  docs,
  paid,
  canEdit,
  canPay,
  upcomingAppt,
  editDetails,
  history = [],
  tries = [],
  now,
}: {
  phase: Phase;
  lead: Lead;
  stage: Status;
  stages: Status[];
  app: Application | undefined;
  docs: { status: string }[];
  paid: number;
  canEdit: boolean;
  canPay: boolean;
  upcomingAppt: Date | null;
  editDetails: React.ReactNode;
  /** The last few things written on calls and notes, newest first. */
  history?: { at: Date; outcome: string | null; body: string; by: string }[];
  /** Outcome of every call so far, oldest first. */
  tries?: string[];
  now: Date;
}) {
  const pipeline = stages.filter((s) => s.kind === "pipeline" && s.active).sort((a, b) => a.sort - b.sort);
  const idx = pipeline.findIndex((s) => s.key === stage.key);
  const next = nextStage(stages, stage);
  const overdue = !!lead.nextFollowUpAt && lead.nextFollowUpAt.getTime() < now.getTime() - 15 * 60_000;
  // The stage's own next action, unless the page is in a later phase than the stage suggests
  // (for example an application already on file while the stage still says Contacted).
  const ownPhase = phaseOf(stage, false, !!next?.isApplied);
  // Plain headings for the talking stages; "book a session" confused counsellors, so it is not used.
  const TALK: Record<string, string> = {
    contacted: "Find their course and budget, then set the next call",
    interested: "Share the fees and course details, then help them apply",
    counselling_scheduled: "Share the fees and course details, then help them apply",
    counselling_completed: "Help them start the application",
  };
  const talkAction = phase === "counsel" ? TALK[stage.key] : undefined;
  const action = talkAction ? talkAction : phase === "closed" ? (lead.closeReason ? `Closed: ${lead.closeReason}` : "Closed") : (ownPhase === phase && stage.nextAction) || DEFAULT_ACTION[phase];
  const verified = docs.filter((d) => d.status === "verified").length;
  const rejected = docs.filter((d) => d.status === "rejected").length;
  // The course fee only; an application fee is not the course fee.
  const fee = lead.feeTotalPaise ?? null;
  const left = fee ? Math.max(0, fee - paid) : null;
  const missing = phase === "counsel" || phase === "reach" ? missingFacts(lead) : [];
  const reopenTo = pipeline.find((s) => s.isContacted && !s.isApplied);
  // Counselling done: two stages from "applied", so the next job is the application.
  const readyToApply = phase === "counsel" && !!next && !!nextStage(stages, next)?.isApplied;

  const facts: Fact[] = [];
  if (!lead.firstCallAt && lead.callDeadlineAt && phase !== "closed") {
    facts.push(["Call by", `${fmtWhen(lead.callDeadlineAt, now)}, or it moves to another counsellor`, "bad"]);
  }
  if (phase === "reach") {
    if (lead.course) facts.push(["Asked about", [lead.course, lead.university].filter(Boolean).join(", ")]);
    facts.push(["Enquired", fmtAgo(lead.createdAt, now)]);
  }
  if (phase === "counsel" || phase === "later") {
    if (lead.course) facts.push(["Interested in", [lead.course, lead.university].filter(Boolean).join(", ")]);
    if (lead.intake) facts.push(["Wants to start", lead.intake]);
    if (upcomingAppt) facts.push(["Counselling", fmtWhen(upcomingAppt, now)]);
  }
  if (phase === "apply" || phase === "admitted" || phase === "enrolled") {
    if (app) facts.push(["Applied to", `${app.course}, ${app.university}`]);
    else if (lead.course) facts.push(["Course", [lead.course, lead.university].filter(Boolean).join(", ")]);
    if (phase === "apply") {
      if (app) facts.push(["Application", APPLICATION_LABEL[app.status]]);
      facts.push(["Documents", docs.length ? `${verified} of ${docs.length} verified${rejected ? `, ${rejected} to redo` : ""}` : "No checklist yet", rejected || (docs.length && verified < docs.length) ? "bad" : undefined]);
      if (app?.deadline) facts.push(["Deadline", app.deadline]);
    } else {
      if (app?.intake || lead.intake) facts.push(["Intake", app?.intake || lead.intake]);
      if (app?.enrollmentNo) facts.push(["Enrolment no.", app.enrollmentNo]);
      else if (app?.appNo) facts.push(["Application no.", app.appNo]);
    }
    if (fee) facts.push(["Fees", left ? `${rupees(paid)} paid, ${rupees(left)} left` : `${rupees(paid)} paid in full`, left ? "bad" : "good"]);
    else if (paid) facts.push(["Fees", `${rupees(paid)} paid`]);
    else if (phase !== "apply") facts.push(["Fees", "Nothing recorded yet", "bad"]);
  }
  if (phase === "closed") {
    facts.push(["Last activity", lead.lastActivityAt ? fmtAgo(lead.lastActivityAt, now) : "None"]);
    facts.push(["Calls made", String(lead.attempts)]);
  }

  return (
    <section aria-labelledby="next-h" className="rounded-xl border bg-card p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="next-h" className="text-lg leading-snug">
            {action}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">Stage: {stage.label}</p>
        </div>
        {phase !== "closed" && phase !== "enrolled" ? (
          <p
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm",
              overdue ? "bg-danger-soft font-medium text-destructive" : lead.nextFollowUpAt ? "bg-muted" : "bg-warning-soft",
            )}
          >
            <CalendarClock className="size-4" aria-hidden />
            {lead.nextFollowUpAt ? `${overdue ? "Overdue since" : "Follow-up"} ${fmtWhen(lead.nextFollowUpAt, now)}` : "No follow-up set"}
          </p>
        ) : null}
      </div>

      {idx >= 0 && phase !== "closed" ? <Journey at={JOURNEY_AT[phase]} color={stageColor(stage.key, stage.tone)} /> : null}

      {phase === "reach" ? <Tries tries={tries} last={lead.lastActivityAt} now={now} /> : null}

      {history.length && phase !== "reach" ? (
        <div className="mt-4 rounded-lg border bg-muted/40 p-3">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <MessageSquareText className="size-4 text-muted-foreground" aria-hidden /> What you talked about before
          </p>
          <ul className="mt-2 flex flex-col gap-2">
            {history.map((h, i) => (
              <li key={i} className="text-sm">
                <p className="whitespace-pre-wrap break-words">{h.body}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {fmtAgo(h.at, now)}, {h.by}
                  {h.outcome ? `, ${(OUTCOME_LABEL as Record<string, string>)[h.outcome] ?? h.outcome}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {facts.length ? (
        <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {facts.map(([k, v, tone]) => (
            <div key={k} className="flex min-w-0 gap-2">
              <dt className="w-32 shrink-0 text-muted-foreground">{k}</dt>
              <dd className={cn("min-w-0 break-words font-medium", tone === "bad" && "text-destructive", tone === "good" && "text-success")}>{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {missing.length && phase === "counsel" ? (
        <div className="mt-4 rounded-lg bg-muted/60 p-3 text-sm">
          <p className="font-medium">Still to find out on the next call</p>
          <p className="mt-0.5 text-muted-foreground">{missing.join(", ")}</p>
          {canEdit ? <div className="mt-2">{editDetails}</div> : null}
        </div>
      ) : null}

      {canEdit ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {(phase === "reach" || phase === "later") && lead.phone ? (
            <>
              <Button asChild className="bg-success text-white hover:bg-success/90">
                <CallLink phone={lead.phone} leadId={lead.id} name={lead.name}>
                  <Phone /> Call now
                </CallLink>
              </Button>
              <Button asChild variant="outline">
                <a href="#log">Log the call</a>
              </Button>
            </>
          ) : null}
          {phase === "counsel" ? (
            <>
              {lead.phone ? (
                <Button asChild className="bg-success text-white hover:bg-success/90">
                  <CallLink phone={lead.phone} leadId={lead.id} name={lead.name}>
                    <Phone /> Call now
                  </CallLink>
                </Button>
              ) : null}
              <Button asChild variant="outline">
                <a href="#log">Log the call</a>
              </Button>
              {readyToApply ? (
                <Button asChild variant="outline">
                  <a href="#admission">Start the application</a>
                </Button>
              ) : null}
            </>
          ) : null}
          {phase === "apply" ? (
            <>
              <Button asChild>
                <a href="#admission">{app ? "Open application" : "Start the application"}</a>
              </Button>
              {next ? (
                <MoveStageButton leadId={lead.id} to={next.key} variant="outline">
                  Move to {next.label}
                </MoveStageButton>
              ) : null}
            </>
          ) : null}
          {phase === "admitted" && next ? (
            <MoveStageButton leadId={lead.id} to={next.key}>
              Mark as {next.label.toLowerCase()}
            </MoveStageButton>
          ) : null}
          {(phase === "admitted" || phase === "enrolled") && canPay && left !== 0 ? (
            <Button asChild variant="outline">
              <a href="#fees">Record a payment</a>
            </Button>
          ) : null}
          {phase === "enrolled" || phase === "admitted" ? (
            <Button asChild variant="outline">
              <a href="#log">Add a note</a>
            </Button>
          ) : null}
          {phase === "closed" && reopenTo ? (
            <MoveStageButton leadId={lead.id} to={reopenTo.key} variant="outline">
              Reopen as {reopenTo.label}
            </MoveStageButton>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Four plain steps instead of every stage: where the student is on the way to admission. */
const JOURNEY = ["Reach", "Talk", "Apply", "Admission"] as const;
const JOURNEY_AT: Record<Phase, number> = { reach: 0, counsel: 1, later: 1, apply: 2, admitted: 3, enrolled: 3, closed: 0 };

function Journey({ at, color }: { at: number; color: string }) {
  return (
    <ol className="mt-3 grid grid-cols-4 gap-1.5" aria-label={`Step ${at + 1} of 4: ${JOURNEY[at]}`}>
      {JOURNEY.map((label, i) => (
        <li key={label} className="flex flex-col gap-1">
          <span className="h-1.5 rounded-full" style={{ background: i <= at ? color : "var(--muted)" }} />
          <span className={cn("text-xs", i === at ? "font-medium text-foreground" : "text-muted-foreground")}>{label}</span>
        </li>
      ))}
    </ol>
  );
}

const TRY_TONE: Record<string, string> = {
  not_answered: "bg-warning",
  busy: "bg-warning",
  switched_off: "bg-warning",
  wrong_number: "bg-destructive",
  junk: "bg-destructive",
  spoke: "bg-success",
};

/** Calls made so far, one mark each, so the counsellor sees the tries before anything else. */
function Tries({ tries, last, now }: { tries: string[]; last: Date | null; now: Date }) {
  const lastOutcome = tries[tries.length - 1];
  return (
    <div className="mt-4 rounded-lg border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium">{tries.length ? `${tries.length} ${tries.length === 1 ? "try" : "tries"} so far` : "Not called yet"}</p>
        {lastOutcome && last ? (
          <p className="text-sm text-muted-foreground">
            Last: {(OUTCOME_LABEL as Record<string, string>)[lastOutcome] ?? lastOutcome}, {fmtAgo(last, now)}
          </p>
        ) : null}
      </div>
      {tries.length ? (
        <ol className="mt-2 flex flex-wrap gap-1.5" aria-label="Calls so far">
          {tries.map((o, i) => (
            <li key={i} className="flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
              <span className={cn("size-2 rounded-full", TRY_TONE[o] ?? "bg-muted-foreground")} aria-hidden />
              {i + 1}. {(OUTCOME_LABEL as Record<string, string>)[o] ?? o}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
