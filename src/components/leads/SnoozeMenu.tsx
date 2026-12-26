"use client";

import { useTransition } from "react";
import { AlarmClock } from "lucide-react";
import { toast } from "sonner";
import { snoozeAction } from "@/app/actions/leads";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const OPTIONS = [
  ["2h", "In 2 hours"],
  ["tomorrow", "Tomorrow, 11 am"],
  ["week", "Next week, 11 am"],
] as const;

/** Move a follow-up in one tap, without opening the student. */
export function SnoozeMenu({ leadId, name }: { leadId: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost" className="h-8 px-2" disabled={pending} aria-label={`Move follow-up for ${name}`}>
          <AlarmClock />
          <span className="sr-only md:not-sr-only">Later</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Follow up</DropdownMenuLabel>
        {OPTIONS.map(([k, label]) => (
          <DropdownMenuItem
            key={k}
            onSelect={() =>
              start(async () => {
                const r = await snoozeAction(leadId, k);
                if (r?.error) toast.error(r.error);
                else if (r?.ok) toast.success(r.ok);
              })
            }
          >
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
