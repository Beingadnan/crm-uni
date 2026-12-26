"use client";

import { useActionState, useState } from "react";
import { partnerRequestAction } from "@/app/actions/partners";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { PARTNER_REQUEST_KINDS } from "@/lib/commissionMeta";
import { ActionForm } from "@/components/common/ActionForm";

export function PartnerRequestForm({ students, defaultStudent }: { students: { id: string; label: string }[]; defaultStudent: string }) {
  const [key, setKey] = useState(0);
  const [s, act, pending] = useActionState(async (prev: Parameters<typeof partnerRequestAction>[0], fd: FormData) => {
    const r = await partnerRequestAction(prev, fd);
    if (r?.ok) setKey((k) => k + 1);
    return r;
  }, null);
  useToastState(s);
  return (
    <ActionForm key={key} action={act} state={s} className="flex flex-col gap-3">
      <Field label="What is it about?">
        <NativeSelect name="kind" required defaultValue="">
          <option value="" disabled>
            Pick one
          </option>
          {PARTNER_REQUEST_KINDS.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Student" hint="optional">
        <NativeSelect name="leadId" defaultValue={defaultStudent}>
          <option value="">Not about one student</option>
          {students.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Details">
        <Textarea name="note" required minLength={5} maxLength={2000} rows={4} />
      </Field>
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? "Sending…" : "Send"}
      </Button>
    </ActionForm>
  );
}
