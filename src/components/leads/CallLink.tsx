"use client";

import { forwardRef } from "react";
import { isMaskedPhone } from "@/lib/format";
import { fullPhone } from "./phoneReveal";

const KEY = "crm.calling";

/**
 * A phone link that remembers who is being called, so when the counsellor comes back to the CRM
 * the "How did the call go?" box opens for that student (see CallReturn).
 */
export const CallLink = forwardRef<HTMLAnchorElement, React.AnchorHTMLAttributes<HTMLAnchorElement> & { phone: string; leadId: string; name: string }>(
  function CallLink({ phone, leadId, name, onClick, ...rest }, ref) {
    const hidden = isMaskedPhone(phone);
    return (
      <a
        ref={ref}
        href={hidden ? "#" : `tel:+91${phone}`}
        onClick={(e) => {
          markCalling(leadId, name, false);
          onClick?.(e);
          if (!hidden) return;
          // Hidden number: fetch this one number, then dial it.
          e.preventDefault();
          void fullPhone(leadId, phone).then((full) => {
            if (full) window.location.href = `tel:+91${full}`;
          });
        }}
        {...rest}
      />
    );
  },
);

/**
 * Remember who is being called. `stayHere` is for calls placed from the phone by the Quick Call
 * extension: the CRM tab never loses focus, so the "How did the call go?" box opens a moment later
 * instead of waiting for the counsellor to come back to the tab.
 */
export function markCalling(leadId: string, name: string, stayHere: boolean) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ leadId, name, at: Date.now() }));
  } catch {
    /* storage blocked: the reminder just won't show */
  }
  if (stayHere) window.setTimeout(() => window.dispatchEvent(new CustomEvent("crm:call-started")), 4_000);
}

export function takeCalling(): { leadId: string; name: string; at: number } | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    sessionStorage.removeItem(KEY);
    const v = JSON.parse(raw) as { leadId?: unknown; name?: unknown; at?: unknown };
    if (typeof v.leadId !== "string" || !/^[0-9a-f-]{36}$/i.test(v.leadId) || typeof v.at !== "number") return null;
    return { leadId: v.leadId, name: typeof v.name === "string" ? v.name : "the student", at: v.at };
  } catch {
    return null;
  }
}
