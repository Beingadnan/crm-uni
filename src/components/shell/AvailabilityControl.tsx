"use client";

import { useOptimistic, useTransition } from "react";
import { Coffee, Users, Zap } from "lucide-react";
import { toast } from "sonner";
import { setAvailabilityAction } from "@/app/actions/team";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

type A = "available" | "break" | "meeting";
const OPT: Record<A, { label: string; icon: typeof Zap; dot: string }> = {
  available: { label: "Available", icon: Zap, dot: "bg-success" },
  break: { label: "On a break", icon: Coffee, dot: "bg-warning" },
  meeting: { label: "In a meeting", icon: Users, dot: "bg-info" },
};

/** Lets someone say they're on a break or in a meeting, so the time isn't counted as idle. */
export function AvailabilityControl({ value }: { value: A }) {
  const [cur, setCur] = useOptimistic(value);
  const [pending, start] = useTransition();
  const pick = (v: A) =>
    start(async () => {
      setCur(v);
      const r = await setAvailabilityAction(v);
      if (r?.error) toast.error(r.error);
      else if (r?.ok) toast.success(r.ok);
    });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={cur === "available" ? "ghost" : "outline"} size="sm" className={cn("gap-2", cur !== "available" && "border-warning/50")} disabled={pending} aria-label={`Status: ${OPT[cur].label}. Change`}>
          <span className={cn("size-2 rounded-full", OPT[cur].dot)} aria-hidden />
          <span className="hidden sm:inline">{OPT[cur].label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>My status</DropdownMenuLabel>
        {(Object.keys(OPT) as A[]).map((k) => {
          const Icon = OPT[k].icon;
          return (
            <DropdownMenuItem key={k} onSelect={() => pick(k)} disabled={k === cur}>
              <Icon /> {OPT[k].label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
