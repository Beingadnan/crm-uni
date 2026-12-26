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
    const check = (e?: Event) => {
      if (document.visibilityState !== "visible") return;
      const c = takeCalling();
      if (!c) return;
      const age = Date.now() - c.at;
      // Quick Call rang the phone while this tab stayed open: open the log now.
      const fromPhone = e?.type === "crm:call-started";
      if (age < 5_000 && !fromPhone) {
        // Came straight back (no dialer); keep waiting for the real return.
        try {
          sessionStorage.setItem("crm.calling", JSON.stringify(c));
        } catch {
          /* ignore */
        }
        return;
      }
      if (age > 2 * 3_600_000) return;
      toast.message(`How did the call with ${c.name} go?`, { description: fromPhone ? "Save the result when you finish the call." : "Pick the result and save it." });
      const target = `/leads/${c.leadId}`;
      if (path === target) document.getElementById("log")?.scrollIntoView({ behavior: "smooth", block: "start" });
      else router.push(`${target}#log`);
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("crm:call-started", check);
    return () => {
      window.removeEventListener("crm:call-started", check);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [router, path]);
  return null;
}
