"use client";

import { useTransition } from "react";
import { PhoneMissed } from "lucide-react";
import { toast } from "sonner";
import { noAnswerAction } from "@/app/actions/leads";
import { Button } from "@/components/ui/button";

/** Logs "not answered" in one tap; the next try is scheduled by the call cadence. */
export function NoAnswerButton({ leadId, name }: { leadId: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-8"
      disabled={pending}
      aria-label={`${name} didn't pick up`}
      onClick={() =>
        start(async () => {
          const r = await noAnswerAction(leadId);
          if (r?.error) toast.error(r.error);
          else if (r?.ok) toast.success(r.ok);
        })
      }
    >
      <PhoneMissed /> <span className="sr-only md:not-sr-only">No answer</span>
    </Button>
  );
}
