"use client";

import { Plus, Trash2 } from "lucide-react";
import { useActionState, useState } from "react";
import { saveCourseAction } from "@/app/actions/admissions";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { Course } from "@/db/schema";
import { ActionForm } from "@/components/common/ActionForm";

/** One course in the catalogue. Fees are only what the university officially publishes. */
export function CourseForm({
  c,
  lists,
}: {
  c?: Course;
  lists: { universities: string[]; campuses: string[]; departments: string[]; documentTypes: string[] };
}) {
  const [s, act, pending] = useActionState(saveCourseAction, null);
  useToastState(s);
  const [inst, setInst] = useState(c?.installments.map((i) => ({ label: i.label, amount: String(i.amountPaise / 100) })) ?? []);
  const docs = [...new Set([...lists.documentTypes, ...(c?.documents ?? [])])];
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-4 rounded-xl border bg-card/60 p-4">
      {c ? <input type="hidden" name="id" value={c.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Course">
          <Input name="name" defaultValue={c?.name} required maxLength={160} placeholder="Online MBA" />
        </Field>
        <Field label="University">
          <Input name="university" list="course-unis" defaultValue={c?.university} required maxLength={120} />
          <datalist id="course-unis">{lists.universities.map((u) => <option key={u} value={u} />)}</datalist>
        </Field>
        <Field label="Department" hint="optional">
          <Input name="department" list="course-depts" defaultValue={c?.department ?? ""} maxLength={80} />
          <datalist id="course-depts">{lists.departments.map((u) => <option key={u} value={u} />)}</datalist>
        </Field>
        <Field label="Campus or mode" hint="optional">
          <Input name="campus" list="course-campuses" defaultValue={c?.campus ?? ""} maxLength={80} />
          <datalist id="course-campuses">{lists.campuses.map((u) => <option key={u} value={u} />)}</datalist>
        </Field>
        <Field label="Level" hint="optional">
          <NativeSelect name="level" defaultValue={c?.level ?? ""}>
            <option value="">Not set</option>
            {["UG", "PG", "Diploma", "Certificate", "Doctorate"].map((l) => (
              <option key={l}>{l}</option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Duration" hint="months">
          <Input name="durationMonths" type="number" min={1} max={119} defaultValue={c?.durationMonths ?? ""} />
        </Field>
        <Field label="Total fee (₹)" hint="official figure only">
          <Input name="feeTotal" inputMode="decimal" defaultValue={c?.feeTotalPaise ? String(c.feeTotalPaise / 100) : ""} />
        </Field>
        <Field label="Fee note" hint="optional">
          <Input name="feeNote" defaultValue={c?.feeNote ?? ""} maxLength={300} placeholder="As per the university website, Dec 2026" />
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Fee instalments (optional)</legend>
        {inst.map((x, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Input name="instLabel" value={x.label} onChange={(e) => setInst((r) => r.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} placeholder="Semester 1" className="w-48" aria-label="Instalment name" />
            <Input name="instAmount" value={x.amount} onChange={(e) => setInst((r) => r.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))} inputMode="decimal" placeholder="Amount ₹" className="w-36" aria-label="Instalment amount" />
            <Button type="button" size="icon" variant="ghost" aria-label="Remove instalment" onClick={() => setInst((r) => r.filter((_, j) => j !== i))}>
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setInst((r) => [...r, { label: "", amount: "" }])}>
          <Plus /> Add instalment
        </Button>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Documents this course needs (none ticked = the standard list)</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {docs.map((d) => (
            <label key={d} className="flex items-center gap-1.5 text-sm">
              <Checkbox name="documents" value={d} defaultChecked={c?.documents.includes(d)} /> {d}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {c ? "Save course" : "Add course"}
        </Button>
        {c ? (
          <Button type="submit" size="sm" variant="ghost" name="delete" value="1" className="text-muted-foreground" disabled={pending}>
            Archive
          </Button>
        ) : null}
      </div>
    </ActionForm>
  );
}
