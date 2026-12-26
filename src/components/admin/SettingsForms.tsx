"use client";

import { Plus, Trash2 } from "lucide-react";
import { useActionState, useState, useTransition } from "react";
import { toast } from "sonner";
import { saveBusinessAction, saveCustomFieldsAction, saveGeneralAction, saveListsAction, savePermissionsAction, saveRuleAction, saveStageAction, saveTemplatesAction } from "@/app/actions/admin";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Role, Status } from "@/db/schema";
import type { CrmSettings, DistributionMode } from "@/lib/defaults";
import { ActionForm } from "@/components/common/ActionForm";

const MODES: [DistributionMode, string, string][] = [
  ["round_robin", "Take turns (round-robin, equal).", "Each lead goes to the next person in line."],
  ["load_balanced", "Lightest load first.", "Goes to whoever has the fewest open leads."],
  ["weighted", "Weighted turns.", "Like taking turns, but someone with weight 2 gets twice as many. Set weights on each employee."],
  ["performance", "Best converters get more.", "Shares by each person's admissions in the last 30 days. Everyone still gets some."],
  ["random", "Random.", "Any available person, by chance."],
];

export function GeneralForm({ cfg, people }: { cfg: CrmSettings; people: { id: string; name: string }[] }) {
  const [s, act, pending] = useActionState(saveGeneralAction, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-medium">How new leads are shared out</legend>
        {MODES.map(([k, title, text]) => (
          <label key={k} className="flex items-start gap-2 text-sm">
            <input type="radio" name="mode" value={k} defaultChecked={cfg.distribution.mode === k} className="mt-1 accent-[var(--primary)]" />
            <span>
              <b>{title}</b> {text}
            </span>
          </label>
        ))}
        <label className="flex items-start gap-2 text-sm">
          <Checkbox name="onlySignedIn" defaultChecked={cfg.distribution.onlySignedIn ?? true} className="mt-0.5" />
          <span>
            <b>Only signed-in counsellors get leads.</b> Counsellors sign in each morning; at the end of their shift they are signed out. Until someone signs in, new leads wait in Unassigned, then go to the first person who signs in.
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox name="preferOnShift" defaultChecked={cfg.distribution.preferOnShift} className="mt-0.5" />
          <span>Give leads to people on shift first. Out of hours, leads still go out, with the first call set for the next shift.</span>
        </label>
        <p className="text-sm text-muted-foreground">
          Always skipped: people on leave, disabled accounts, and anyone at their daily limit or their open-lead limit. Rules by course, source, state, campaign and more are under Routing.
        </p>
      </fieldset>
      <fieldset>
        <legend className="mb-1 font-medium">Backup people</legend>
        <p className="mb-2 text-sm text-muted-foreground">When nobody else can take a lead (everyone full, on leave or off), it goes to one of these instead of waiting. With &ldquo;only signed-in counsellors&rdquo; on, a backup person must be signed in too.</p>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {people.map((p) => (
            <label key={p.id} className="flex items-center gap-1.5 text-sm">
              <Checkbox name="fallbackIds" value={p.id} defaultChecked={cfg.distribution.fallbackIds?.includes(p.id)} /> {p.name}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">Duplicates</legend>
        <p className="text-sm text-muted-foreground">The same mobile number is always the same student: a new enquiry joins the existing lead and its counsellor is told.</p>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox name="mergeOnEmail" defaultChecked={cfg.duplicates?.mergeOnEmail} className="mt-0.5" />
          <span>Also treat the same email as the same student, even with a different number (the new number is kept as their WhatsApp).</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox name="flagSameName" defaultChecked={cfg.duplicates?.flagSameName ?? true} className="mt-0.5" />
          <span>Show leads with the same name and course or city under Duplicates, to review and merge.</span>
        </label>
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="mb-1 font-medium">Team monitoring</legend>
        <Field label="Idle alert after" hint="minutes with nothing logged, 0 = off">
          <Input name="idleMinutes" type="number" min={0} max={480} defaultValue={cfg.monitoring.idleMinutes} />
        </Field>
        <Field label="Flag calls logged in a burst" hint="this many within 5 minutes">
          <Input name="burstCalls" type="number" min={3} max={100} defaultValue={cfg.monitoring.burstCalls} />
        </Field>
        <Field label="Daily summary at" hint="India time; empty = off">
          <Input name="summaryAt" type="time" defaultValue={cfg.monitoring.summaryAt} />
        </Field>
        <Field label="Flag breaks longer than" hint="minutes in a day">
          <Input name="maxBreakMinutes" type="number" min={0} max={480} defaultValue={cfg.monitoring.maxBreakMinutes} />
        </Field>
        <p className="text-sm text-muted-foreground sm:col-span-2 lg:col-span-4">
          Idle alerts go to the person and their team leader, branch manager and admins, at most every 2 hours, only during their shift, only when students are waiting, and never while someone has said they are on a break or in a meeting. The summary goes to the owner and admins on Team Today and in notifications.
        </p>
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-1 font-medium">First call (SLA)</legend>
        <Field label="Call new leads within" hint="working minutes">
          <Input name="firstCallMinutes" type="number" min={1} max={1440} defaultValue={cfg.sla.firstCallMinutes} />
        </Field>
        <Field label="Minutes to call each new lead" hint="working minutes per lead; leads not called in time move on, 0 = off">
          <Input name="minutesPerLead" type="number" min={0} max={60} defaultValue={cfg.sla.minutesPerLead} />
        </Field>
        <Field label="Not called? Move to the next person after" hint="working minutes; used only when the line above is 0">
          <Input name="reassignAfterMinutes" type="number" min={0} max={1440} defaultValue={cfg.sla.reassignAfterMinutes} />
        </Field>
        <Field label="No work on a lead? Move it after" hint="days without a call, note or stage change, when no follow-up is still ahead; 0 = off">
          <Input name="staleDays" type="number" min={0} max={60} defaultValue={cfg.sla.staleDays} />
        </Field>
        <Field label="New leads one person holds at a time" hint="not yet called; 0 = no limit">
          <Input name="maxUncalled" type="number" min={0} max={500} defaultValue={cfg.distribution.maxUncalled ?? 0} />
        </Field>
        <p className="text-sm text-muted-foreground sm:col-span-2">
          When the first call is late, the counsellor and their team leader, branch manager and admins are notified. Someone holding the most new leads gets more only after calling some; until then new leads go to others or wait.
        </p>
      </fieldset>
      <label className="flex items-start gap-2 text-sm">
        <Checkbox name="reopenClosed" defaultChecked={cfg.reEnquiry.reopenClosed} className="mt-0.5" />
        <span>A closed lead that enquires again reopens (admitted and enrolled students stay as they are).</span>
      </label>
      <Button type="submit" disabled={pending} className="self-start">
        Save
      </Button>
    </ActionForm>
  );
}

const TONES = [
  ["info", "Blue"],
  ["warn", "Amber"],
  ["good", "Green"],
  ["best", "Solid green"],
  ["bad", "Red"],
  ["neutral", "Grey"],
];

export function StageRow({ st, fields, stages }: { st?: Status; fields: [string, string][]; stages: { key: string; label: string }[] }) {
  const [s, act, pending] = useActionState(saveStageAction, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="grid items-end gap-3 border-b py-3 last:border-0 md:grid-cols-[4rem_minmax(0,1.2fr)_8rem_minmax(0,1.6fr)_auto_auto_auto]">
      {st ? <input type="hidden" name="key" value={st.key} /> : null}
      <Field label="Order">
        <Input name="sort" type="number" defaultValue={st?.sort ?? 50} />
      </Field>
      <Field label="Name">
        <Input name="label" defaultValue={st?.label} required maxLength={60} />
      </Field>
      <Field label="Colour">
        <NativeSelect name="tone" defaultValue={st?.tone ?? "neutral"}>
          {TONES.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Suggested next step">
        <Input name="nextAction" defaultValue={st?.nextAction ?? ""} maxLength={200} />
      </Field>
      {!st ? (
        <Field label="Type">
          <NativeSelect name="kind" defaultValue="pipeline">
            <option value="pipeline">Pipeline stage</option>
            <option value="outcome">Outcome (closes)</option>
          </NativeSelect>
        </Field>
      ) : null}
      <div className="flex flex-col gap-1 pb-1 text-sm">
        <label className="flex items-center gap-2">
          <Checkbox name="needsFollowUp" defaultChecked={st?.needsFollowUp} /> Ask for a follow-up
        </label>
        <label className="flex items-center gap-2">
          <Checkbox name="active" defaultChecked={st ? st.active : true} /> In use
        </label>
        {!st ? (
          <label className="flex items-center gap-2">
            <Checkbox name="isQualified" /> Counts as qualified
          </label>
        ) : null}
        {!st ? <input type="hidden" name="isContacted" value="on" /> : null}
      </div>
      <Button type="submit" size="sm" variant={st ? "outline" : "default"} disabled={pending}>
        {st ? "Save" : "Add stage"}
      </Button>
      <details className="md:col-span-full">
        <summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">
          Rules for entering this stage
          {st?.requiredFields.length || st?.allowedFrom.length ? (
            <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
              {[st.requiredFields.length ? `${st.requiredFields.length} required` : null, st.allowedFrom.length ? `from ${st.allowedFrom.length} stages` : null].filter(Boolean).join(", ")}
            </span>
          ) : null}
        </summary>
        <div className="mt-3 grid gap-4 rounded-xl bg-muted/50 p-3 md:grid-cols-2">
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Must be filled first</legend>
            <div className="grid grid-cols-2 gap-1.5">
              {fields.map(([k, l]) => (
                <label key={k} className="flex items-center gap-1.5 text-sm">
                  <Checkbox name="requiredFields" value={k} defaultChecked={st?.requiredFields.includes(k)} /> {l}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Can only come from (none ticked = any stage)</legend>
            <div className="grid grid-cols-2 gap-1.5">
              {stages
                .filter((x) => x.key !== st?.key)
                .map((x) => (
                  <label key={x.key} className="flex items-center gap-1.5 text-sm">
                    <Checkbox name="allowedFrom" value={x.key} defaultChecked={st?.allowedFrom.includes(x.key)} /> {x.label}
                  </label>
                ))}
            </div>
          </fieldset>
          {!st || (st.isClosed && !st.isAdmitted) ? (
            <label className="flex items-center gap-2 text-sm md:col-span-2">
              <Checkbox name="needsReason" defaultChecked={st?.needsReason} /> Ask why when a lead closes here (reasons are in Lists)
            </label>
          ) : null}
          <p className="text-xs text-muted-foreground md:col-span-2">Actions that should happen when a lead enters a stage (notify finance, create the document checklist, and so on) are set under Automation.</p>
        </div>
      </details>
    </ActionForm>
  );
}

export function PermissionsForm({
  role,
  label,
  perms,
  all,
  locked,
}: {
  role: Role;
  label: string;
  perms: string[];
  all: [string, string][];
  locked: boolean;
}) {
  const [s, act, pending] = useActionState(savePermissionsAction, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-3 rounded-lg border p-4">
      <input type="hidden" name="role" value={role} />
      <p className="font-medium">{label}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {all.map(([k, l]) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <Checkbox name="perm" value={k} defaultChecked={perms.includes(k) || role === "super_admin"} disabled={locked} /> {l}
          </label>
        ))}
      </div>
      {!locked ? (
        <Button type="submit" size="sm" variant="outline" disabled={pending} className="self-start">
          Save {label}
        </Button>
      ) : null}
    </ActionForm>
  );
}

export function RuleForm({
  rule,
  people,
  teams,
  branches,
  sources,
}: {
  rule?: { id: string; name: string; priority: number; active: boolean; match: Record<string, string[] | undefined>; memberIds: string[]; teamIds: string[]; branch: string | null };
  people: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  branches: string[];
  sources: [string, string][];
}) {
  const [s, act, pending] = useActionState(saveRuleAction, null);
  useToastState(s);
  const j = (k: string) => (rule?.match[k] ?? []).join(", ");
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-4 rounded-lg border p-4">
      {rule ? <input type="hidden" name="id" value={rule.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Rule name">
          <Input name="name" defaultValue={rule?.name} required placeholder="MBA leads to the MBA team" />
        </Field>
        <Field label="Order" hint="lower runs first">
          <Input name="priority" type="number" defaultValue={rule?.priority ?? 100} />
        </Field>
        <Field label="Course contains one of" hint="comma separated">
          <Input name="course" defaultValue={j("course")} placeholder="MBA, BBA" />
        </Field>
        <Field label="University is one of">
          <Input name="university" defaultValue={j("university")} />
        </Field>
        <Field label="Language is one of">
          <Input name="language" defaultValue={j("language")} />
        </Field>
        <Field label="State is one of">
          <Input name="state" defaultValue={j("state")} placeholder="Uttar Pradesh, Bihar" />
        </Field>
        <Field label="City is one of">
          <Input name="city" defaultValue={j("city")} placeholder="Lucknow, Kanpur" />
        </Field>
        <Field label="Campaign is one of">
          <Input name="campaign" defaultValue={j("campaign")} />
        </Field>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-sm font-medium">Priority (none ticked = any)</legend>
          <div className="flex gap-3 pt-1">
            {["high", "medium", "low"].map((p) => (
              <label key={p} className="flex items-center gap-1.5 text-sm capitalize">
                <Checkbox name="leadPriority" value={p} defaultChecked={rule?.match.priority?.includes(p)} /> {p}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Source is one of (none ticked = any)</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {sources.map(([k, l]) => (
            <label key={k} className="flex items-center gap-1.5 text-sm">
              <Checkbox name="source" value={k} defaultChecked={rule?.match.source?.includes(k)} /> {l}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium">Share these leads among (people, whole teams, or a branch)</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {people.map((p) => (
            <label key={p.id} className="flex items-center gap-1.5 text-sm">
              <Checkbox name="memberIds" value={p.id} defaultChecked={rule?.memberIds.includes(p.id)} /> {p.name}
            </label>
          ))}
        </div>
        {teams.length ? (
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {teams.map((t) => (
              <label key={t.id} className="flex items-center gap-1.5 text-sm">
                <Checkbox name="teamIds" value={t.id} defaultChecked={rule?.teamIds.includes(t.id)} /> Team: {t.name}
              </label>
            ))}
          </div>
        ) : null}
        <Field label="Branch" hint="everyone in it" className="max-w-xs">
          <NativeSelect name="branch" defaultValue={rule?.branch ?? ""}>
            <option value="">No branch</option>
            {branches.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </NativeSelect>
        </Field>
      </fieldset>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox name="active" defaultChecked={rule ? rule.active : true} /> Rule is on
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          Save rule
        </Button>
        {rule ? (
          <Button type="submit" size="sm" variant="ghost" className="text-destructive" name="delete" value="1" disabled={pending}>
            Remove
          </Button>
        ) : null}
      </div>
    </ActionForm>
  );
}

export function TemplatesEditor({ cfg, stages }: { cfg: CrmSettings; stages: { key: string; label: string }[] }) {
  const [msgs, setMsgs] = useState(cfg.messageTemplates);
  const [fus, setFus] = useState(cfg.followUpTemplates);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <h3 className="font-medium">WhatsApp messages</h3>
        <p className="text-sm text-muted-foreground">{"{name}, {counsellor} and {course} are filled in for each student."}</p>
        {msgs.map((m, i) => (
          <div key={i} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto]">
            <Input value={m.name} onChange={(e) => setMsgs(msgs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="Template name" />
            <Textarea value={m.text} rows={2} onChange={(e) => setMsgs(msgs.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} aria-label="Message" />
            <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => setMsgs(msgs.filter((_, j) => j !== i))}>
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button variant="outline" size="sm" className="self-start" onClick={() => setMsgs([...msgs, { name: "New message", text: "" }])}>
          <Plus /> Add message
        </Button>
      </section>
      <section className="flex flex-col gap-3">
        <h3 className="font-medium">Follow-up templates</h3>
        <p className="text-sm text-muted-foreground">Picking one when logging a call fills the note, the stage and the next follow-up time.</p>
        {fus.map((t, i) => {
          const up = (p: Partial<typeof t>) => setFus(fus.map((x, j) => (j === i ? { ...x, ...p } : x)));
          return (
            <div key={i} className="grid gap-2 rounded-lg border p-3 md:grid-cols-[11rem_minmax(0,1fr)_10rem_5rem_5rem_auto]">
              <Input value={t.name} onChange={(e) => up({ name: e.target.value })} aria-label="Name" />
              <Input value={t.note} onChange={(e) => up({ note: e.target.value })} aria-label="Note" />
              <NativeSelect value={t.stage ?? ""} onChange={(e) => up({ stage: e.target.value || undefined })} aria-label="Stage">
                <option value="">Keep stage</option>
                {stages.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </NativeSelect>
              <Input type="number" min={0} max={365} value={t.inDays} onChange={(e) => up({ inDays: Number(e.target.value) })} aria-label="In days" title="In days" />
              <Input type="number" min={0} max={23} value={t.hour} onChange={(e) => up({ hour: Number(e.target.value) })} aria-label="At hour" title="At hour (0-23)" />
              <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => setFus(fus.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </div>
          );
        })}
        <Button variant="outline" size="sm" className="self-start" onClick={() => setFus([...fus, { name: "New template", note: "", inDays: 1, hour: 11 }])}>
          <Plus /> Add template
        </Button>
      </section>
      <Button
        className="self-start"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await saveTemplatesAction({ messageTemplates: msgs, followUpTemplates: fus });
            if (r?.error) toast.error(r.error);
            else toast.success(r?.ok);
          })
        }
      >
        Save templates
      </Button>
    </div>
  );
}

export function ListsForm({ cfg }: { cfg: CrmSettings }) {
  const [s, act, pending] = useActionState(saveListsAction, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Courses" hint="one per line">
          <Textarea name="courses" defaultValue={cfg.courses.join("\n")} rows={10} />
        </Field>
        <Field label="Universities" hint="one per line">
          <Textarea name="universities" defaultValue={cfg.universities.join("\n")} rows={10} />
        </Field>
        <Field label="Admission sessions" hint="one per line">
          <Textarea name="intakes" defaultValue={cfg.intakes.join("\n")} rows={10} placeholder="July 2027" />
        </Field>
        <Field label="Campuses or study modes" hint="one per line">
          <Textarea name="campuses" defaultValue={cfg.campuses.join("\n")} rows={6} placeholder="Online" />
        </Field>
        <Field label="Departments" hint="one per line">
          <Textarea name="departments" defaultValue={cfg.departments.join("\n")} rows={6} placeholder="Management" />
        </Field>
        <Field label="Standard document checklist" hint="one per line">
          <Textarea name="documentTypes" defaultValue={cfg.documentTypes.join("\n")} rows={6} />
        </Field>
        <Field label="Reasons a lead is lost" hint="asked when a lead closes; one per line">
          <Textarea name="closeReasons" defaultValue={cfg.closeReasons.join("\n")} rows={8} />
        </Field>
        <Field label="Tags" hint="labels counsellors can put on students; one per line">
          <Textarea name="tags" defaultValue={cfg.tags.join("\n")} rows={8} />
        </Field>
        <Field label="Office holidays" hint="YYYY-MM-DD, one per line; no SLA clock or 'not started' flags on these days">
          <Textarea name="holidays" defaultValue={cfg.holidays.join("\n")} rows={8} placeholder="2027-01-26" />
        </Field>
      </div>
      <Button type="submit" disabled={pending} className="self-start">
        Save lists
      </Button>
    </ActionForm>
  );
}

export function CustomFieldsEditor({ initial }: { initial: CrmSettings["customFields"] }) {
  const [rows, setRows] = useState(initial.map((r) => ({ ...r, optionsText: r.options.join(", ") })));
  const [pending, start] = useTransition();
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const save = () =>
    start(async () => {
      const r = await saveCustomFieldsAction(
        rows.map((x) => ({
          key: x.key || x.label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "field",
          label: x.label.trim(),
          type: x.type,
          options: x.optionsText.split(",").map((o) => o.trim()).filter(Boolean),
        })),
      );
      if (r?.error) toast.error(r.error);
      else toast.success(r?.ok ?? "Saved");
    });
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Extra questions every lead can have, such as work experience or current employer. They show on the student&apos;s page and in the edit form, and stages can require them.
      </p>
      {rows.map((r, i) => (
        <div key={i} className="grid items-end gap-3 rounded-xl border p-3 sm:grid-cols-[minmax(0,1.2fr)_9rem_minmax(0,1.5fr)_auto]">
          <Field label="Field name">
            <Input value={r.label} onChange={(e) => set(i, { label: e.target.value })} maxLength={60} placeholder="Work experience" />
          </Field>
          <Field label="Type">
            <NativeSelect value={r.type} onChange={(e) => set(i, { type: e.target.value as typeof r.type })}>
              <option value="text">Text</option>
              <option value="number">Number</option>
              <option value="date">Date</option>
              <option value="select">Pick from a list</option>
            </NativeSelect>
          </Field>
          <Field label="Choices" hint="comma separated, for lists">
            <Input value={r.optionsText} disabled={r.type !== "select"} onChange={(e) => set(i, { optionsText: e.target.value })} placeholder="0-2 years, 2-5 years, 5+ years" />
          </Field>
          <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${r.label || "field"}`} onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>
            <Trash2 />
          </Button>
          {r.key ? <p className="text-xs text-muted-foreground sm:col-span-4">Key: {r.key} (used in imports and the sheet sync)</p> : null}
        </div>
      ))}
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setRows((r) => [...r, { key: "", label: "", type: "text", options: [], optionsText: "" }])}>
          <Plus /> Add a field
        </Button>
        <Button type="button" size="sm" disabled={pending} onClick={save}>
          {pending ? "Saving…" : "Save fields"}
        </Button>
      </div>
    </div>
  );
}

export function BusinessForm({ cfg }: { cfg: CrmSettings }) {
  const [s, act, pending] = useActionState(saveBusinessAction, null);
  useToastState(s);
  const b = cfg.business;
  return (
    <ActionForm action={act} state={s} className="flex max-w-2xl flex-col gap-4">
      <p className="text-sm text-muted-foreground">Shown at the top of partner statements and exports. Leave a field empty to keep it off.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Business name"><Input name="name" defaultValue={b.name} required maxLength={120} /></Field>
        <Field label="Website"><Input name="website" type="url" defaultValue={b.website} placeholder="https://" maxLength={200} /></Field>
        <Field label="Email"><Input name="email" type="email" defaultValue={b.email} maxLength={160} /></Field>
        <Field label="Phone"><Input name="phone" type="tel" defaultValue={b.phone} maxLength={30} /></Field>
        <Field label="WhatsApp"><Input name="whatsapp" type="tel" defaultValue={b.whatsapp} maxLength={30} /></Field>
        <Field label="GSTIN" hint="optional"><Input name="gstin" defaultValue={b.gstin} maxLength={20} /></Field>
      </div>
      <Field label="Address"><Textarea name="address" defaultValue={b.address} rows={3} maxLength={400} /></Field>
      <div><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save business details"}</Button></div>
    </ActionForm>
  );
}
