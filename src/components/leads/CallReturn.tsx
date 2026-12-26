"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { takeCalling } from "./CallLink";

/**
 * After a call started from the CRM, coming back to the app opens that student's call log so the
 * result is saved straight away. Ignores returns within 5 seconds (the dialer didn't open) and
 * calls older than 2 hours.
 */
export function CallReturn() {
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== "visible") return;
      const c = takeCalling();
      if (!c) return;
      const age = Date.now() - c.at;
      if (age < 5_000) {
        // Came straight back (no dialer); keep waiting for the real return.
        try {
          sessionStorage.setItem("crm.calling", JSON.stringify(c));
        } catch {
          /* ignore */
        }
        return;
      }
      if (age > 2 * 3_600_000) return;
      toast.message(`How did the call with ${c.name} go?`, { description: "Pick the result and save it." });
      const target = `/leads/${c.leadId}`;
      if (path === target) document.getElementById("log")?.scrollIntoView({ behavior: "smooth", block: "start" });
      else router.push(`${target}#log`);
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [router, path]);
  return null;
}
