"use client";

import { useActionState, useState } from "react";
import { addLeadAction, editLeadAction, reassignAction } from "@/app/actions/leads";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { CustomField } from "@/lib/defaults";
import type { Lead } from "@/db/schema";
import { SOURCE_LABEL } from "@/lib/sources";
import { ActionForm } from "@/components/common/ActionForm";

const REASSIGN_REASONS = ["Counsellor on leave", "Counsellor overloaded", "Student asked for someone else", "Needs a senior counsellor", "Counsellor left", "Team change"];

export function ReassignForm({ leadIds, people }: { leadIds: string[]; people: { id: string; label: string }[] }) {
  const [s, act, pending] = useActionState(reassignAction, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-3">
      {leadIds.map((id) => (
        <input key={id} type="hidden" name="leadId" value={id} />
      ))}
      <NativeSelect name="to" required defaultValue="" aria-label="Give to">
        <option value="" disabled>
          Pick a person
        </option>
        <option value="auto">Next in turn (automatic)</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect name="reason" defaultValue="" aria-label="Why">
        <option value="">Reason (optional)</option>
        {REASSIGN_REASONS.map((r) => (
          <option key={r}>{r}</option>
        ))}
      </NativeSelect>
      <Button type="submit" variant="outline" size="sm" disabled={pending} className="self-start">
        Give lead
      </Button>
    </ActionForm>
  );
}

export function EditLeadDialog({ lead, intakes, campuses = [], customFields = [], canPhone = true }: { lead: Lead; intakes: string[]; campuses?: string[]; customFields?: CustomField[]; canPhone?: boolean }) {
  const [open, setOpen] = useState(false);
  const [s, act, pending] = useActionState(async (p: Parameters<typeof editLeadAction>[0], fd: FormData) => {
    const r = await editLeadAction(p, fd);
    if (r?.ok) setOpen(false);
    return r;
  }, null);
  useToastState(s);
  const f = (name: keyof Lead, label: string, type = "text") => (
    <Field label={label} htmlFor={`e-${name}`}>
      <Input id={`e-${name}`} name={name} type={type} defaultValue={(lead[name] as string | null) ?? ""} />
    </Field>
  );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Edit details
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit {lead.name}</DialogTitle>
          <DialogDescription>Changes are saved to the history with what they were before.</DialogDescription>
        </DialogHeader>
        <ActionForm action={act} state={s} className="grid gap-4 sm:grid-cols-2">
          <input type="hidden" name="leadId" value={lead.id} />
          {f("name", "Name")}
          {/* Numbers are changed only by people who can see them; the server checks this too. */}
          {canPhone ? f("phone", "Mobile", "tel") : null}
          {canPhone ? f("whatsapp", "WhatsApp, if different", "tel") : null}
          {f("email", "Email", "email")}
          {f("city", "City")}
          {f("state", "State")}
          {f("course", "Course")}
          {f("university", "University")}
          {f("qualification", "Qualification")}
          <Field label="Wants to start" htmlFor="e-intake">
            <Input id="e-intake" name="intake" list="intakes" defaultValue={lead.intake ?? ""} />
            <datalist id="intakes">{intakes.map((i) => <option key={i} value={i} />)}</datalist>
          </Field>
          {f("language", "Language")}
          <Field label="Campus or mode" htmlFor="e-campus">
            <Input id="e-campus" name="campus" list="campuses" defaultValue={lead.campus ?? ""} />
            <datalist id="campuses">{campuses.map((i) => <option key={i} value={i} />)}</datalist>
          </Field>
          <p className="pt-2 text-sm font-medium sm:col-span-2">Parent or guardian</p>
          {f("parentName", "Name")}
          {canPhone ? f("parentPhone", "Mobile", "tel") : null}
          <Field label="Relation" htmlFor="e-parentRelation">
            <Input id="e-parentRelation" name="parentRelation" list="relations" defaultValue={lead.parentRelation ?? ""} />
            <datalist id="relations">{["Father", "Mother", "Guardian", "Spouse", "Sibling"].map((i) => <option key={i} value={i} />)}</datalist>
          </Field>
          {customFields.length ? <p className="pt-2 text-sm font-medium sm:col-span-2">More details</p> : null}
          {customFields.map((cf) => (
            <Field key={cf.key} label={cf.label} htmlFor={`cf-${cf.key}`}>
              {cf.type === "select" ? (
                <NativeSelect id={`cf-${cf.key}`} name={`custom_${cf.key}`} defaultValue={lead.custom[cf.key] ?? ""}>
                  <option value="">Not set</option>
                  {cf.options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </NativeSelect>
              ) : (
                <Input id={`cf-${cf.key}`} name={`custom_${cf.key}`} type={cf.type === "number" ? "number" : cf.type === "date" ? "date" : "text"} defaultValue={lead.custom[cf.key] ?? ""} />
              )}
            </Field>
          ))}
          <Field label="Priority">
            <NativeSelect name="priority" defaultValue={lead.priority}>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </NativeSelect>
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={pending}>
              Save details
            </Button>
          </div>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}

const MANUAL_SOURCES = ["phone", "walk_in", "whatsapp", "referral", "portal", "landing_page", "google_lead_form", "other", "manual"] as const;

export function AddLeadForm({
  people,
  canChoose,
  lists,
}: {
  people: { id: string; label: string }[];
  canChoose: boolean;
  lists: { universities: string[]; courses: string[]; intakes: string[] };
}) {
  const [s, act, pending] = useActionState(addLeadAction, null);
  useToastState(s);
  const [source, setSource] = useState("phone");
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-5 rounded-xl border bg-card p-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Student name" htmlFor="n">
          <Input id="n" name="name" required maxLength={120} autoComplete="off" />
        </Field>
        <Field label="Mobile" hint="10 digits" htmlFor="p">
          <Input id="p" name="phone" type="tel" inputMode="numeric" required autoComplete="off" />
        </Field>
        <Field label="WhatsApp" hint="if different" htmlFor="w">
          <Input id="w" name="whatsapp" type="tel" inputMode="numeric" autoComplete="off" />
        </Field>
        <Field label="Email" htmlFor="em">
          <Input id="em" name="email" type="email" required maxLength={200} autoComplete="off" />
        </Field>
        <Field label="City" htmlFor="c">
          <Input id="c" name="city" />
        </Field>
        <Field label="State" htmlFor="st">
          <Input id="st" name="state" />
        </Field>
        <Field label="Course" htmlFor="co">
          <Input id="co" name="course" list="courses" />
          <datalist id="courses">{lists.courses.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="University" htmlFor="u">
          <Input id="u" name="university" list="unis" />
          <datalist id="unis">{lists.universities.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="Qualification" htmlFor="q">
          <Input id="q" name="qualification" placeholder="Graduate, 12th…" />
        </Field>
        <Field label="Wants to start" htmlFor="i">
          <Input id="i" name="intake" list="intakes" />
          <datalist id="intakes">{lists.intakes.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="How they came">
          <NativeSelect name="source" value={source} onChange={(e) => setSource(e.target.value)}>
            {MANUAL_SOURCES.map((k) => (
              <option key={k} value={k}>
                {SOURCE_LABEL[k]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {["referral", "portal", "other"].includes(source) ? (
          <Field label={source === "referral" ? "Referred by" : source === "portal" ? "Which portal" : "Where from"} htmlFor="sd">
            <Input id="sd" name="sourceDetail" maxLength={120} />
          </Field>
        ) : null}
        {canChoose ? (
          <Field label="Give to">
            <NativeSelect name="owner" defaultValue="auto">
              <option value="auto">Next in turn (automatic)</option>
              <option value="me">Me</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
        ) : null}
      </div>
      <Field label="Note" hint="optional" htmlFor="nt">
        <Textarea id="nt" name="notes" maxLength={2000} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending} className="bg-brand text-brand-foreground hover:bg-brand/90">
          {pending ? "Saving…" : "Add lead"}
        </Button>
        <p className="text-sm text-muted-foreground">If this number is already a lead, the enquiry is added to it instead of making a second one.</p>
      </div>
    </ActionForm>
  );
}
