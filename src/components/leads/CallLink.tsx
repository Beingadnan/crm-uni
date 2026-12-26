"use client";

import { forwardRef } from "react";

const KEY = "crm.calling";

/**
 * A phone link that remembers who is being called, so when the counsellor comes back to the CRM
 * the "How did the call go?" box opens for that student (see CallReturn).
 */
export const CallLink = forwardRef<HTMLAnchorElement, React.AnchorHTMLAttributes<HTMLAnchorElement> & { phone: string; leadId: string; name: string }>(
  function CallLink({ phone, leadId, name, onClick, ...rest }, ref) {
    return (
      <a
        ref={ref}
        href={`tel:+91${phone}`}
        onClick={(e) => {
          try {
            sessionStorage.setItem(KEY, JSON.stringify({ leadId, name, at: Date.now() }));
          } catch {
            /* storage blocked: the reminder just won't show */
          }
          onClick?.(e);
        }}
        {...rest}
      />
    );
  },
);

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
