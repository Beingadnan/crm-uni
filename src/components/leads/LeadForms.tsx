"use client";

import { useActionState, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { followUpAction, logCallAction, noteAction, stageAction } from "@/app/actions/leads";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Status } from "@/db/schema";
import { OUTCOME_LABEL } from "@/lib/format";
import { MIN_NOTE, NOTE_REQUIRED, QUICK_NOTES, replyOptions, type Reply } from "@/lib/callReplies";
import { cn } from "@/lib/utils";
import { FollowUpPicker, istAtLocal } from "./FollowUpPicker";
import { ActionForm } from "@/components/common/ActionForm";

const FAILED = ["not_answered", "busy", "switched_off"];

export function LogCallForm({
  leadId,
  stages,
  current,
  reasons,
  calling = true,
}: {
  leadId: string;
  stages: Status[];
  current: Status;
  reasons: string[];
  calling?: boolean;
}) {
  const [outcome, setOutcome] = useState("");
  const [reply, setReply] = useState("");
  const [ownStage, setOwnStage] = useState("");
  const [changing, setChanging] = useState(false);
  const [note, setNote] = useState("");
  const [when, setWhen] = useState("");
  const router = useRouter();
  // Keep a half-written note if the page reloads or the counsellor steps away.
  const draftKey = `crm.callDraft.${leadId}`;
  // A note left from an earlier visit, offered back (read only in the browser).
  const saved = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return localStorage.getItem(draftKey);
      } catch {
        return null;
      }
    },
    () => null,
  );
  useEffect(() => {
    try {
      if (note.trim()) localStorage.setItem(draftKey, note);
    } catch {
      /* storage blocked */
    }
    if (!note.trim() && !outcome) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [note, outcome, draftKey]);
  // Remembered per browser: after saving, open the next student in the queue.
  const nextBox = useRef<HTMLInputElement>(null);
  const applyNextPref = () => {
    try {
      if (nextBox.current) nextBox.current.checked = localStorage.getItem("crm.nextAfterCall") !== "0";
    } catch {
      /* storage blocked: keep the default */
    }
  };
  const toggleNext = (v: boolean) => {
    try {
      localStorage.setItem("crm.nextAfterCall", v ? "1" : "0");
    } catch {
      /* not saved; fine for this visit */
    }
  };
  const [s, act, pending] = useActionState(async (prev: Parameters<typeof logCallAction>[0], fd: FormData) => {
    const r = await logCallAction(prev, fd);
    if (r?.ok) {
      setOutcome("");
      setReply("");
      setOwnStage("");
      setChanging(false);
      setNote("");
      setWhen("");
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* storage blocked */
      }
      if (nextBox.current?.checked && r.next) {
        toast.message(`Next: ${r.next.name}`, { action: { label: "Back", onClick: () => router.push(`/leads/${leadId}`) } });
        router.push(`/leads/${r.next.id}#log`);
      } else router.refresh();
    }
    return r;
  }, null);
  // The form clears itself after a save; keep this person's "open my next student" choice.
  useEffect(applyNextPref, [s]);
  useToastState(s);

  const replies = replyOptions(current, stages);
  const chosen = replies.find((r) => r.key === reply);
  const choices = stages.filter((x) => x.active && x.isContacted);
  const stageKey = changing && ownStage ? ownStage : chosen?.to ?? "";
  const picked = stages.find((x) => x.key === stageKey);
  const noteNeeded = NOTE_REQUIRED.has(outcome);
  const noteOk = !noteNeeded || note.trim().length >= MIN_NOTE;
  const spokeReady = outcome !== "spoke" || !!picked;
  const pickReply = (r: Reply) => {
    setReply(r.key);
    setChanging(false);
    setOwnStage("");
    setWhen(r.follow ? istAtLocal(r.follow.days, r.follow.hour) : "");
  };

  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-4">
      <input type="hidden" name="leadId" value={leadId} />
      <fieldset>
        <legend className="mb-2 text-sm font-medium">How did the call go?</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {Object.entries(OUTCOME_LABEL).map(([k, label]) => (
            <label
              key={k}
              className={cn(
                "flex min-h-11 cursor-pointer items-center justify-center rounded-lg border px-2 py-2.5 text-center text-sm font-medium transition-colors hover:bg-accent has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50",
                k === "spoke" && "border-success/50 text-success",
                k === "junk" && "border-destructive/40 text-destructive hover:bg-danger-soft",
                outcome === k && (k === "spoke" ? "border-success bg-success text-white hover:bg-success" : k === "junk" ? "border-destructive bg-danger-soft" : "border-primary bg-accent"),
              )}
            >
              <input type="radio" name="outcome" value={k} required className="sr-only" checked={outcome === k}
                onChange={() => {
                  setOutcome(k);
                  // A quick note belongs to the result it was picked for.
                  if (Object.values(QUICK_NOTES).some((l) => l.includes(note))) setNote("");
                }}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      {FAILED.includes(outcome) ? (
        <p className="rounded-lg bg-accent px-3 py-2 text-sm">
          {current.isContacted
            ? "The next try is set for about an hour from now, in working hours."
            : "The next try is set for you: 1 hour, 4 hours, next morning, then every other day. After 6 tries the lead closes as Not Reachable."}
        </p>
      ) : null}
      {outcome === "wrong_number" ? <p className="rounded-lg bg-accent px-3 py-2 text-sm">The lead will close as Invalid / Wrong number.</p> : null}
      {outcome === "junk" ? <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm">The lead moves to Junk. You or anyone can call it again later from the Junk tab.</p> : null}

      {outcome === "spoke" ? (
        <>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">What did they say?</legend>
            <div className="flex flex-wrap gap-2">
              {replies.map((r) => (
                <button
                  type="button"
                  key={r.key}
                  aria-pressed={reply === r.key}
                  onClick={() => pickReply(r)}
                  className={cn(
                    "min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    r.tone === "bad" && "text-destructive",
                    reply === r.key && (r.tone === "bad" ? "border-destructive bg-danger-soft" : r.tone === "good" ? "border-success bg-success/10 text-success" : "border-primary bg-accent"),
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </fieldset>
          {stageKey ? <input type="hidden" name="statusKey" value={stageKey} /> : null}
          {chosen ? (
            <p className="-mt-1 text-sm text-muted-foreground">
              Stage becomes <b className="text-foreground">{picked?.label ?? chosen.to}</b>.{" "}
              <button type="button" className="underline" onClick={() => setChanging((v) => !v)}>
                {changing ? "Keep this" : "Change"}
              </button>
            </p>
          ) : null}
          {changing ? (
            <Field label="Stage now">
              <NativeSelect value={ownStage || chosen?.to || ""} onChange={(e) => setOwnStage(e.target.value)}>
                {choices.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          ) : null}
          {picked && picked.key !== current.key && picked.isClosed && !picked.isAdmitted ? <ReasonField reasons={reasons} required={picked.needsReason} /> : null}
          {picked && !picked.isClosed ? (
            <Field label="Next follow-up" hint={picked.needsFollowUp ? "needed" : "optional, otherwise next morning"}>
              <FollowUpPicker required={picked.needsFollowUp} value={when} onChange={setWhen} />
            </Field>
          ) : null}
        </>
      ) : null}

      {outcome ? (
        <>
          {QUICK_NOTES[outcome] ? (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick notes">
              {QUICK_NOTES[outcome].map((q) => (
                <Button type="button" key={q} size="xs" variant={note === q ? "default" : "outline"} aria-pressed={note === q} onClick={() => setNote(q)}>
                  {q}
                </Button>
              ))}
            </div>
          ) : null}
          {saved && !note ? (
            <p className="flex items-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm">
              You have an unsaved note for this student.
              <button type="button" className="font-medium underline" onClick={() => setNote(saved)}>
                Restore it
              </button>
            </p>
          ) : null}
          <Field label="Note" hint="required">
            <Textarea
              name="note"
              maxLength={2000}
              value={note}
              required={noteNeeded}
              minLength={noteNeeded ? MIN_NOTE : undefined}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder={chosen?.hint ?? (outcome === "spoke" ? "Pick what they said, then write the main points" : "Tap a quick note above or write your own")}
            />
          </Field>
        </>
      ) : null}
      {calling && outcome ? (
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input ref={nextBox} type="checkbox" defaultChecked onChange={(e) => toggleNext(e.target.checked)} className="size-4 accent-[var(--primary)]" />
          Open my next student after saving
        </label>
      ) : null}
      {outcome ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending || !noteOk || !spokeReady}>
            {pending ? "Saving…" : "Save call"}
          </Button>
          {!spokeReady ? <span className="text-sm text-muted-foreground">Pick what they said</span> : !noteOk ? <span className="text-sm text-muted-foreground">Write a short note to save</span> : null}
        </div>
      ) : null}
    </ActionForm>
  );
}

/** Why a lead is closing, from the admin's list. */
export function ReasonField({ reasons, required, name = "closeReason" }: { reasons: string[]; required: boolean; name?: string }) {
  return (
    <Field label="Why is it closing?" hint={required ? "needed" : "optional"}>
      <NativeSelect name={name} defaultValue="" required={required}>
        <option value="">Pick a reason</option>
        {reasons.map((r) => (
          <option key={r}>{r}</option>
        ))}
      </NativeSelect>
    </Field>
  );
}

export function StageForm({ leadId, stages, current, reasons }: { leadId: string; stages: Status[]; current: string; reasons: string[] }) {
  const [s, act, pending] = useActionState(stageAction, null);
  useToastState(s);
  const [key, setKey] = useState(current);
  const picked = stages.find((x) => x.key === key);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-3">
      <input type="hidden" name="leadId" value={leadId} />
      <NativeSelect name="statusKey" value={key} onChange={(e) => setKey(e.target.value)} aria-label="Stage">
        <optgroup label="Pipeline">
          {stages.filter((x) => x.kind === "pipeline" && x.active).map((x) => (
            <option key={x.key} value={x.key}>
              {x.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Outcomes">
          {stages.filter((x) => x.kind === "outcome" && x.active).map((x) => (
            <option key={x.key} value={x.key}>
              {x.label}
            </option>
          ))}
        </optgroup>
      </NativeSelect>
      {picked?.needsFollowUp && key !== current ? <FollowUpPicker /> : null}
      {picked && key !== current && picked.isClosed && !picked.isAdmitted ? <ReasonField reasons={reasons} required={picked.needsReason} /> : null}
      <Button type="submit" variant="outline" size="sm" disabled={pending || key === current} className="self-start">
        Change stage
      </Button>
    </ActionForm>
  );
}

export function FollowUpForm({ leadId, moving = false, reasons = [] }: { leadId: string; moving?: boolean; reasons?: readonly string[] }) {
  const [s, act, pending] = useActionState(followUpAction, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-3">
      <input type="hidden" name="leadId" value={leadId} />
      <FollowUpPicker required />
      {moving ? (
        <Field label="Why are you moving it?">
          <NativeSelect name="reason" required defaultValue="">
            <option value="" disabled>
              Pick a reason
            </option>
            {reasons.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </NativeSelect>
        </Field>
      ) : null}
      <Input name="note" placeholder="What for? (optional)" maxLength={500} aria-label="Follow-up note" />
      <Button type="submit" variant="outline" size="sm" disabled={pending} className="self-start">
        Set follow-up
      </Button>
    </ActionForm>
  );
}

export function NoteForm({ leadId }: { leadId: string }) {
  const [text, setText] = useState("");
  const [s, act, pending] = useActionState(async (p: Parameters<typeof noteAction>[0], fd: FormData) => {
    const r = await noteAction(p, fd);
    if (r?.ok) setText("");
    return r;
  }, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-3">
      <input type="hidden" name="leadId" value={leadId} />
      <Textarea name="note" required maxLength={2000} aria-label="Note" placeholder="Counselling notes, what they asked…" value={text} onChange={(e) => setText(e.target.value)} />
      <Button type="submit" variant="outline" size="sm" disabled={pending || !text.trim()} className="self-start">
        Add note
      </Button>
    </ActionForm>
  );
}
