"use client";

import { useActionState, useState } from "react";
import { saveMemberAction } from "@/app/actions/admin";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ROLES, type TeamMember } from "@/db/schema";
import { ROLE_LABEL } from "@/lib/permissions";
import { ActionForm } from "@/components/common/ActionForm";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function MemberDialog({
  m,
  teams,
  canMakeSuper,
  trigger,
}: {
  m?: TeamMember;
  teams: { id: string; name: string }[];
  canMakeSuper: boolean;
  trigger: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [s, act, pending] = useActionState(async (p: Parameters<typeof saveMemberAction>[0], fd: FormData) => {
    const r = await saveMemberAction(p, fd);
    if (r?.ok) setOpen(false);
    return r;
  }, null);
  useToastState(s);
  const days = m?.workDays ?? [1, 2, 3, 4, 5, 6];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{m ? `Edit ${m.name}` : "Add an employee"}</DialogTitle>
          <DialogDescription>Only people listed here can sign in, with Google or a password, using this email.</DialogDescription>
        </DialogHeader>
        <ActionForm action={act} state={s} className="flex flex-col gap-4">
          {m ? <input type="hidden" name="id" value={m.id} /> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name">
              <Input name="name" defaultValue={m?.name} required maxLength={80} />
            </Field>
            <Field label="Work email">
              <Input name="email" type="email" defaultValue={m?.email} required />
            </Field>
            <Field label="Phone" hint="optional">
              <Input name="phone" type="tel" defaultValue={m?.phone ?? ""} />
            </Field>
            <Field label="Role">
              <NativeSelect name="role" defaultValue={m?.role ?? "counsellor"}>
                {ROLES.filter((r) => r !== "partner").filter((r) => r !== "super_admin" || canMakeSuper || m?.role === "super_admin").map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Team">
              <NativeSelect name="teamId" defaultValue={m?.teamId ?? ""}>
                <option value="">No team</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Branch" hint="for branch managers">
              <Input name="branch" defaultValue={m?.branch ?? ""} placeholder="Noida" />
            </Field>
            <Field label="New leads per day" hint="0 = none">
              <Input name="dailyCap" type="number" min={0} max={500} defaultValue={m?.dailyCap ?? 40} />
            </Field>
            <Field label="Most open leads at once" hint="0 = no limit">
              <Input name="maxOpen" type="number" min={0} max={5000} defaultValue={m?.maxOpen ?? 0} />
            </Field>
            <Field label="Weight" hint="for weighted sharing, 1 to 10">
              <Input name="weight" type="number" min={1} max={10} defaultValue={m?.weight ?? 1} />
            </Field>
            <Field label="Languages" hint="comma separated">
              <Input name="languages" defaultValue={m?.languages.join(", ")} placeholder="Hindi, English" />
            </Field>
            <Field label="Shift starts">
              <Input name="workStart" type="time" defaultValue={m?.workStart ?? "10:00"} required />
            </Field>
            <Field label="Shift ends">
              <Input name="workEnd" type="time" defaultValue={m?.workEnd ?? "18:00"} required />
            </Field>
            <Field label="On leave until" hint="no new leads up to this date">
              <Input name="onLeaveUntil" type="date" defaultValue={m?.onLeaveUntil ?? ""} />
            </Field>
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Works on</legend>
            <div className="flex flex-wrap gap-3">
              {DAYS.map((d, i) => (
                <label key={d} className="flex items-center gap-1.5 text-sm">
                  <Checkbox name="workDays" value={String(i)} defaultChecked={days.includes(i)} /> {d}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-5">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox name="receivesLeads" defaultChecked={m ? m.receivesLeads : true} /> Gets new leads automatically
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox name="active" defaultChecked={m ? m.active : true} /> Active (can sign in)
            </label>
          </div>
          <Button type="submit" disabled={pending} className="self-start">
            {m ? "Save" : "Add employee"}
          </Button>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}
