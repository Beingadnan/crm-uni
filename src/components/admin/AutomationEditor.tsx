"use client";

import { ArrowDown, Plus, Trash2, Zap } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { saveAutomationAction } from "@/app/actions/admissions";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { AutomationAction, AutomationCondition, AutomationTrigger } from "@/db/schema";

type Opt = { value: string; label: string };
export type AutomationDraft = {
  id?: string;
  name: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  triggerConfig: { stageKey?: string; minutes?: number };
  conditions: AutomationCondition[];
  actions: AutomationAction[];
};

const TRIGGERS: [AutomationTrigger, string][] = [
  ["lead_created", "A new lead arrives"],
  ["lead_assigned", "A lead is given to someone"],
  ["stage_changed", "A lead moves to a stage"],
  ["lead_untouched", "A new lead is not called for a while"],
  ["follow_up_overdue", "A follow-up is overdue"],
  ["application_submitted", "An application is submitted"],
  ["documents_complete", "All documents are verified"],
  ["payment_recorded", "A fee payment is recorded"],
];
const FIELDS: [AutomationCondition["field"], string][] = [
  ["source", "Source"],
  ["course", "Course"],
  ["university", "University"],
  ["state", "State"],
  ["city", "City"],
  ["campaign", "Campaign"],
  ["priority", "Priority"],
  ["stage", "Current stage"],
  ["has_partner", "Brought by a partner"],
];
const ACTIONS: [AutomationAction["type"], string][] = [
  ["notify", "Send a notification"],
  ["follow_up", "Make sure there is a follow-up"],
  ["set_priority", "Set the priority"],
  ["change_stage", "Move to a stage"],
  ["reassign", "Give the lead to someone else"],
  ["add_note", "Add a note to the timeline"],
  ["create_checklist", "Create the document checklist"],
  ["book_appointment", "Book an appointment"],
];
const RECIPIENTS: [string, string][] = [
  ["owner", "The lead's counsellor"],
  ["supervisors", "Their team leader, branch manager and admins"],
  ["finance", "Finance team"],
  ["admins", "Admins"],
  ["admissions", "Admissions officers"],
  ["member", "A named person"],
];

function blankAction(type: AutomationAction["type"]): AutomationAction {
  switch (type) {
    case "notify":
      return { type, to: "owner", message: "{name} needs attention" };
    case "follow_up":
      return { type, inHours: 24 };
    case "set_priority":
      return { type, priority: "high" };
    case "change_stage":
      return { type, stageKey: "" };
    case "reassign":
      return { type };
    case "add_note":
      return { type, text: "" };
    case "create_checklist":
      return { type };
    case "book_appointment":
      return { type, inHours: 24, kind: "counselling" };
  }
}

function Box({ tone, label, children }: { tone: number; label: string; children: React.ReactNode }) {
  return (
    <section style={{ "--h": tone } as React.CSSProperties} className="hue-card flex flex-col gap-3 rounded-2xl border p-4">
      <p className="hue-text text-xs font-bold">{label}</p>
      {children}
    </section>
  );
}

export function AutomationEditor({
  initial,
  stages,
  people,
  sources,
  trigger: openWith,
}: {
  initial?: AutomationDraft;
  stages: Opt[];
  people: Opt[];
  sources: Opt[];
  trigger: React.ReactNode;
}) {
  const fresh: AutomationDraft = { name: "", enabled: true, trigger: "stage_changed", triggerConfig: { stageKey: stages[0]?.value }, conditions: [], actions: [blankAction("notify")] };
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<AutomationDraft>(initial ?? fresh);
  const [pending, start] = useTransition();
  const router = useRouter();
  const setAction = (i: number, a: AutomationAction) => setD((x) => ({ ...x, actions: x.actions.map((y, j) => (j === i ? a : y)) }));
  const setCond = (i: number, c: AutomationCondition) => setD((x) => ({ ...x, conditions: x.conditions.map((y, j) => (j === i ? c : y)) }));
  const save = () =>
    start(async () => {
      const r = await saveAutomationAction(d);
      if (r?.error) toast.error(r.error);
      else {
        toast.success(r?.ok ?? "Saved");
        setOpen(false);
        if (!initial) setD(fresh);
        router.refresh();
      }
    });
  const valueHint = (f: AutomationCondition["field"]) => (f === "source" ? sources.map((s) => s.value).join(", ") : f === "stage" ? "stage keys, e.g. interested" : f === "priority" ? "high, medium, low" : "comma separated");

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setD(initial ?? fresh);
      }}
    >
      <DialogTrigger asChild>{openWith}</DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Zap className="size-5 text-primary" aria-hidden /> {initial ? "Edit automation" : "New automation"}
          </DialogTitle>
          <DialogDescription>When something happens, and the lead matches, the CRM does the actions for you.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Field label="Name">
            <Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} maxLength={100} placeholder="Admitted: tell finance" />
          </Field>

          <Box tone={282} label="WHEN">
            <NativeSelect value={d.trigger} onChange={(e) => setD({ ...d, trigger: e.target.value as AutomationTrigger, triggerConfig: e.target.value === "stage_changed" ? { stageKey: stages[0]?.value } : e.target.value === "lead_untouched" || e.target.value === "follow_up_overdue" ? { minutes: 60 } : {} })} aria-label="Trigger">
              {TRIGGERS.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </NativeSelect>
            {d.trigger === "stage_changed" ? (
              <Field label="Stage">
                <NativeSelect value={d.triggerConfig.stageKey ?? ""} onChange={(e) => setD({ ...d, triggerConfig: { stageKey: e.target.value } })}>
                  {stages.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            ) : null}
            {d.trigger === "lead_untouched" || d.trigger === "follow_up_overdue" ? (
              <Field label={d.trigger === "lead_untouched" ? "Not called after" : "Overdue by"} hint="minutes">
                <Input type="number" min={1} value={d.triggerConfig.minutes ?? 60} onChange={(e) => setD({ ...d, triggerConfig: { minutes: Number(e.target.value) } })} className="w-32" />
              </Field>
            ) : null}
          </Box>
          <ArrowDown className="mx-auto size-4 text-muted-foreground" aria-hidden />

          <Box tone={200} label="IF (optional)">
            {d.conditions.length === 0 ? <p className="text-sm text-muted-foreground">Every lead. Add a condition to narrow it down.</p> : null}
            {d.conditions.map((c, i) => (
              <div key={i} className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_minmax(0,1.4fr)_auto]">
                <NativeSelect value={c.field} onChange={(e) => setCond(i, { ...c, field: e.target.value as AutomationCondition["field"], op: e.target.value === "has_partner" ? "is" : "in", values: e.target.value === "has_partner" ? ["yes"] : [] })} aria-label="Field">
                  {FIELDS.map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </NativeSelect>
                {c.field === "has_partner" ? (
                  <NativeSelect value={c.values[0] ?? "yes"} onChange={(e) => setCond(i, { ...c, op: "is", values: [e.target.value] })} aria-label="Value">
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </NativeSelect>
                ) : (
                  <>
                    <NativeSelect value={c.op} onChange={(e) => setCond(i, { ...c, op: e.target.value as "in" | "not_in" })} aria-label="Match">
                      <option value="in">is one of</option>
                      <option value="not_in">is not</option>
                    </NativeSelect>
                    <Input value={c.values.join(", ")} onChange={(e) => setCond(i, { ...c, values: e.target.value.split(",").map((v) => v.trim()) })} placeholder={valueHint(c.field)} aria-label="Values" />
                  </>
                )}
                <Button type="button" size="icon" variant="ghost" aria-label="Remove condition" onClick={() => setD({ ...d, conditions: d.conditions.filter((_, j) => j !== i) })}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setD({ ...d, conditions: [...d.conditions, { field: "course", op: "in", values: [] }] })}>
              <Plus /> Add condition
            </Button>
          </Box>
          <ArrowDown className="mx-auto size-4 text-muted-foreground" aria-hidden />

          <Box tone={155} label="THEN">
            {d.actions.map((a, i) => (
              <div key={i} className="flex flex-col gap-2 rounded-xl border bg-background/70 p-3">
                <div className="flex items-center gap-2">
                  <NativeSelect value={a.type} onChange={(e) => setAction(i, blankAction(e.target.value as AutomationAction["type"]))} aria-label="Action">
                    {ACTIONS.map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </NativeSelect>
                  <Button type="button" size="icon" variant="ghost" aria-label="Remove action" disabled={d.actions.length === 1} onClick={() => setD({ ...d, actions: d.actions.filter((_, j) => j !== i) })}>
                    <Trash2 />
                  </Button>
                </div>
                {a.type === "notify" ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <NativeSelect value={a.to} onChange={(e) => setAction(i, { ...a, to: e.target.value as typeof a.to })} aria-label="Who">
                      {RECIPIENTS.map(([k, l]) => (
                        <option key={k} value={k}>
                          {l}
                        </option>
                      ))}
                    </NativeSelect>
                    {a.to === "member" ? (
                      <NativeSelect value={a.memberId ?? ""} onChange={(e) => setAction(i, { ...a, memberId: e.target.value })} aria-label="Person">
                        <option value="">Pick someone</option>
                        {people.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </NativeSelect>
                    ) : null}
                    <Input value={a.message} onChange={(e) => setAction(i, { ...a, message: e.target.value })} maxLength={200} placeholder="Message: {name}, {course}, {stage}, {owner}" className="sm:col-span-2" aria-label="Message" />
                  </div>
                ) : null}
                {a.type === "follow_up" ? (
                  <div className="grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)]">
                    <Input type="number" min={0} value={a.inHours} onChange={(e) => setAction(i, { ...a, inHours: Number(e.target.value) })} aria-label="Within hours" />
                    <Input value={a.note ?? ""} onChange={(e) => setAction(i, { ...a, note: e.target.value })} placeholder="Note (optional)" aria-label="Note" />
                    <p className="text-xs text-muted-foreground sm:col-span-2">Within this many hours. An earlier follow-up the counsellor already set is kept.</p>
                  </div>
                ) : null}
                {a.type === "set_priority" ? (
                  <NativeSelect value={a.priority} onChange={(e) => setAction(i, { ...a, priority: e.target.value as "urgent" | "high" | "medium" | "low" })} aria-label="Priority">
                    <option value="urgent">Urgent</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </NativeSelect>
                ) : null}
                {a.type === "change_stage" ? (
                  <NativeSelect value={a.stageKey} onChange={(e) => setAction(i, { ...a, stageKey: e.target.value })} aria-label="Stage">
                    <option value="">Pick a stage</option>
                    {stages.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </NativeSelect>
                ) : null}
                {a.type === "reassign" ? (
                  <NativeSelect value={a.memberId ?? ""} onChange={(e) => setAction(i, { type: "reassign", memberId: e.target.value || undefined })} aria-label="Give to">
                    <option value="">The next person in turn</option>
                    {people.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </NativeSelect>
                ) : null}
                {a.type === "add_note" ? <Input value={a.text} onChange={(e) => setAction(i, { ...a, text: e.target.value })} maxLength={1000} placeholder="Note text" aria-label="Note text" /> : null}
                {a.type === "book_appointment" ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input type="number" min={1} value={a.inHours} onChange={(e) => setAction(i, { ...a, inHours: Number(e.target.value) })} aria-label="In hours" />
                    <NativeSelect value={a.kind} onChange={(e) => setAction(i, { ...a, kind: e.target.value })} aria-label="Kind">
                      {["counselling", "call", "visit", "document check"].map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                ) : null}
                {a.type === "create_checklist" ? <p className="text-xs text-muted-foreground">Uses the course&apos;s own document list, or the standard list from Settings.</p> : null}
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" className="self-start" disabled={d.actions.length >= 10} onClick={() => setD({ ...d, actions: [...d.actions, blankAction("notify")] })}>
              <Plus /> Add action
            </Button>
          </Box>

          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={d.enabled} onCheckedChange={(v) => setD({ ...d, enabled: v === true })} /> Turned on
          </label>
          <Button type="button" onClick={save} disabled={pending} className="self-start">
            {pending ? "Saving…" : "Save automation"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
