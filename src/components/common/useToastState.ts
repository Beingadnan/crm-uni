"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import type { ActionState } from "@/app/actions/common";

/** Shows each action result once as a toast. */
export function useToastState(s: ActionState) {
  useEffect(() => {
    if (!s?.at) return;
    if (s.error) toast.error(s.error);
    else if (s.ok) toast.success(s.ok);
  }, [s?.at, s?.error, s?.ok]);
}
