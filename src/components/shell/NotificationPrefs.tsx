"use client";

import { useActionState } from "react";
import { notificationPrefsAction } from "@/app/actions/admissions";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ActionForm } from "@/components/common/ActionForm";

export function NotificationPrefs({ options, muted }: { options: [string, string, boolean][]; muted: string[] }) {
  const [s, act, pending] = useActionState(notificationPrefsAction, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map(([k, label, locked]) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <Checkbox name="on" value={k} defaultChecked={locked || !muted.includes(k)} disabled={locked} /> {label}
            {locked ? <span className="text-xs text-muted-foreground">(always on)</span> : null}
          </label>
        ))}
      </div>
      <Button size="sm" variant="outline" disabled={pending} className="self-start">
        Save notification settings
      </Button>
    </ActionForm>
  );
}
