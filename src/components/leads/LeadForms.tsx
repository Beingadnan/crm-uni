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
import type { CrmSettings } from "@/lib/defaults";
import { INTEREST_LEVELS, NEXT_ACTIONS, OUTCOME_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FollowUpPicker, istAtLocal } from "./FollowUpPicker";
import { ActionForm } from "@/components/common/ActionForm";

const FAILED = ["not_answered", "busy", "switched_off"];

export function LogCallForm({
  leadId,
  stages,
  current,
  templates,
  reasons,
  calling = true,
}: {
  leadId: string;
  stages: Status[];
  current: Status;
  templates: CrmSettings["followUpTemplates"];
  reasons: string[];
  calling?: boolean;
}) {
  const [outcome, setOutcome] = useState("");
  const [stage, setStage] = useState("");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState("");
  const [askHelp, setAskHelp] = useState(false);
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
      setStage("");
      setNote("");
      setWhen("");
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* storage blocked */
      }
      if (askHelp) {
        setAskHelp(false);
        router.push(`/leads/${leadId}?help=1`);
      } else if (nextBox.current?.checked && r.next) {
        toast.message(`Next: ${r.next.name}`, { action: { label: "Back", onClick: () => router.push(`/leads/${leadId}`) } });
        router.push(`/leads/${r.next.id}#log`);
      }
    }
    return r;
  }, null);
  // The form clears itself after a save; keep this person's "open my next student" choice.
  useEffect(applyNextPref, [s]);
  useToastState(s);
  const choices = stages.filter((x) => x.active && x.isContacted);
  const picked = stages.find((x) => x.key === (stage || (current.isContacted ? current.key : "contacted")));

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
                "flex cursor-pointer items-center justify-center rounded-lg border px-2 py-2.5 text-center text-sm font-medium transition-colors hover:bg-accent has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50",
                k === "junk" && "border-destructive/40 text-destructive hover:bg-danger-soft",
                outcome === k && (k === "spoke" ? "border-success bg-success/10" : k === "junk" ? "border-destructive bg-danger-soft" : "border-primary bg-accent"),
              )}
            >
              <input type="radio" name="outcome" value={k} required className="sr-only" checked={outcome === k} onChange={() => setOutcome(k)} />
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
          {templates.length ? (
            <Field label="Quick note" hint="optional">
              <NativeSelect
                defaultValue=""
                onChange={(e) => {
                  const t = templates.find((x) => x.name === e.target.value);
                  if (!t) return;
                  setNote(t.note);
                  if (t.stage && choices.some((c) => c.key === t.stage)) setStage(t.stage);
                  setWhen(istAtLocal(t.inDays, t.hour));
                }}
              >
                <option value="">Pick a template</option>
                {templates.map((t) => (
                  <option key={t.name}>{t.name}</option>
                ))}
              </NativeSelect>
            </Field>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Stage now">
              <NativeSelect name="statusKey" value={stage || picked?.key || ""} onChange={(e) => setStage(e.target.value)} required>
                {choices.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="How interested?" hint="optional">
              <NativeSelect name="interest" defaultValue="">
                <option value="">Not sure yet</option>
                {INTEREST_LEVELS.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Next step" hint="optional">
              <NativeSelect name="nextAction" defaultValue="">
                <option value="">Pick one</option>
                {NEXT_ACTIONS.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Priority">
              <NativeSelect name="priority" defaultValue="">
                <option value="">Keep as is</option>
                <option value="urgent">Urgent</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </NativeSelect>
            </Field>
          </div>
          {picked && picked.key !== current.key && picked.isClosed && !picked.isAdmitted ? (
            <ReasonField reasons={reasons} required={picked.needsReason} />
          ) : null}
          {picked && !picked.isClosed ? (
            <Field label="Next follow-up" hint={picked.needsFollowUp ? "needed" : "optional, otherwise next morning"}>
              <FollowUpPicker required={picked.needsFollowUp} value={when} onChange={setWhen} />
            </Field>
          ) : null}
          <Field label="Call length" hint="minutes, optional">
            <Input name="durationMin" type="number" min={0} max={600} inputMode="numeric" className="w-28" />
          </Field>
        </>
      ) : null}

      {saved && !note ? (
        <p className="flex items-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm">
          You have an unsaved note for this student.
          <button type="button" className="font-medium underline" onClick={() => setNote(saved)}>
            Restore it
          </button>
        </p>
      ) : null}
      <Field label="Note" hint="what they said, what they need">
        <Textarea name="note" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Write the important points from the call" />
      </Field>
      {calling ? (
      <>
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        <input type="checkbox" checked={askHelp} onChange={(e) => setAskHelp(e.target.checked)} className="size-4 accent-[var(--primary)]" />
        Needs senior help: ask my team leader after saving
      </label>
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        <input ref={nextBox} type="checkbox" defaultChecked onChange={(e) => toggleNext(e.target.checked)} className="size-4 accent-[var(--primary)]" />
        Open my next student after saving
      </label>
      </>
      ) : null}
      <Button type="submit" disabled={pending || !outcome} className="self-start">
        {pending ? "Saving…" : "Save call"}
      </Button>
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
