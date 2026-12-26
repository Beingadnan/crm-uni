"use client";

import { startTransition, useActionState } from "react";
import { toggleAutomationAction } from "@/app/actions/admissions";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

export function AutomationToggle({ id, enabled, name }: { id: string; enabled: boolean; name: string }) {
  const [s, act, pending] = useActionState(toggleAutomationAction, null);
  useToastState(s);
  return (
    <div className="flex items-center gap-2">
      <Switch
        checked={enabled}
        disabled={pending}
        aria-label={`${name} on or off`}
        onCheckedChange={(v) => {
          const fd = new FormData();
          fd.set("id", id);
          fd.set("enabled", v ? "on" : "off");
          startTransition(() => act(fd));
        }}
      />
      <form
        action={(fd) => {
          if (window.confirm(`Remove "${name}"? Its run history goes too.`)) act(fd);
        }}
      >
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="delete" value="1" />
        <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={pending}>
          Remove
        </Button>
      </form>
    </div>
  );
}
