"use client";

import { useActionState } from "react";
import { saveTeamAction } from "@/app/actions/admin";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ActionForm } from "@/components/common/ActionForm";

export function TeamForm({
  team,
  people,
}: {
  team?: { id: string; name: string; branch: string | null; leaderId: string | null; memberIds: string[] };
  people: { id: string; name: string; role: string }[];
}) {
  const [s, act, pending] = useActionState(saveTeamAction, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-4">
      {team ? <input type="hidden" name="id" value={team.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Team name">
          <Input name="name" defaultValue={team?.name} required maxLength={80} />
        </Field>
        <Field label="Branch" hint="optional">
          <Input name="branch" defaultValue={team?.branch ?? ""} placeholder="Noida" />
        </Field>
        <Field label="Team leader">
          <NativeSelect name="leaderId" defaultValue={team?.leaderId ?? ""}>
            <option value="">None</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Members</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {people.map((p) => (
            <label key={p.id} className="flex items-center gap-2 text-sm">
              <Checkbox name="memberIds" value={p.id} defaultChecked={team?.memberIds.includes(p.id)} /> {p.name}
              <span className="text-xs text-muted-foreground">{p.role}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {team ? "Save team" : "Create team"}
        </Button>
        {team ? (
          <Button type="submit" size="sm" variant="ghost" className="text-destructive" name="delete" value="1" disabled={pending}>
            Remove team
          </Button>
        ) : null}
      </div>
    </ActionForm>
  );
}
