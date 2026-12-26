"use client";

import { useState, useTransition } from "react";
import { Coffee, Presentation, Radio } from "lucide-react";
import { toast } from "sonner";
import { setAvailabilityAction } from "@/app/actions/team";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const OPTS = {
  available: { label: "Available", icon: Radio, cls: "text-success" },
  break: { label: "On break", icon: Coffee, cls: "text-warning" },
  meeting: { label: "In a meeting", icon: Presentation, cls: "text-info" },
} as const;
type K = keyof typeof OPTS;

/** Tell the team you're on a break or in a meeting, so you aren't counted as idle. */
export function AvailabilitySwitch({ initial }: { initial: K }) {
  const [v, setV] = useState<K>(initial);
  const [pending, start] = useTransition();
  const cur = OPTS[v];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" disabled={pending} className={cn("gap-1.5", v !== "available" && "bg-accent")} aria-label={`Your status: ${cur.label}. Change`}>
          <cur.icon className={cn("size-4", cur.cls)} />
          <span className="hidden sm:inline">{cur.label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Your status</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={v}
          onValueChange={(next) =>
            start(async () => {
              const before = v;
              setV(next as K);
              const r = await setAvailabilityAction(next);
              if (r?.error) {
                setV(before);
                toast.error(r.error);
              } else if (r?.ok) toast.success(r.ok);
            })
          }
        >
          {(Object.keys(OPTS) as K[]).map((k) => {
            const O = OPTS[k];
            return (
              <DropdownMenuRadioItem key={k} value={k}>
                <O.icon className={cn("size-4", O.cls)} /> {O.label}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
