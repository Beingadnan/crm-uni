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
          onClick?.(e);
          if (!hidden) {
            // Quick Call by Callyzer puts its button beside the number on this page: press that,
            // so the call goes out from the work phone. Without the extension, the tel: link dials.
            if (pressQuickCall(leadId)) {
              e.preventDefault();
              markCalling(leadId, name, true);
            } else markCalling(leadId, name, false);
            return;
          }
          // Hidden number: fetch this one number; once it shows, the extension can see it.
          e.preventDefault();
          void fullPhone(leadId, phone).then((full) => {
            if (!full) return;
            window.setTimeout(() => {
              if (pressQuickCall(leadId)) markCalling(leadId, name, true);
              else {
                markCalling(leadId, name, false);
                window.location.href = `tel:+91${full}`;
              }
            }, 900);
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

/**
 * Press the Quick Call by Callyzer button the extension added beside this student's number
 * (see PhoneText). Anything inside the number's box that the CRM did not draw is the extension's.
 * Returns false when the extension isn't there, so the caller falls back to a tel: link.
 */
export function pressQuickCall(leadId: string): boolean {
  for (const box of document.querySelectorAll<HTMLElement>(`[data-call-lead="${CSS.escape(leadId)}"]`)) {
    const own = box.querySelector("a[data-own-tel]");
    const foreign = [...box.querySelectorAll<HTMLElement>("*")].find((el) => el !== own && !el.hasAttribute("data-own"));
    if (foreign) {
      foreign.click();
      return true;
    }
  }
  return false;
}
