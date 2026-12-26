"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { moveStageAction } from "@/app/actions/leads";
import { Button } from "@/components/ui/button";

/** One-click move to a named stage; the server checks permission and any required fields. */
export function MoveStageButton({ leadId, to, children, variant = "default" }: { leadId: string; to: string; children: React.ReactNode; variant?: "default" | "outline" }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant={variant}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await moveStageAction(leadId, to);
          if (r && "error" in r && r.error) {
            toast.error(r.error, { description: "Use the Stage tab below to add what's missing." });
            return;
          }
          toast.success("Stage updated");
          router.refresh();
        })
      }
    >
      {pending ? "Saving…" : children}
    </Button>
  );
}
