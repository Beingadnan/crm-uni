"use client";

import { formatPhoneSafe, isMaskedPhone } from "@/lib/format";
import { fullPhone, useShownPhone } from "./phoneReveal";
import { cn } from "@/lib/utils";
import { markCalling } from "./CallLink";

/**
 * A student's number as plain "+91 98765 43210" text, so the Quick Call by Callyzer extension can
 * find it and put its call button beside it (or the counsellor can select it and right-click
 * "Call with Quick Call"). A click anywhere in here, including on the extension's button when it
 * sits inside, counts as starting a call, so the CRM then asks how the call went.
 */
export function PhoneText({ phone, leadId, name, className }: { phone: string; leadId?: string; name?: string; className?: string }) {
  // A hidden number shows for 2 minutes after Call or WhatsApp opened it.
  const opened = useShownPhone(leadId);
  const hidden = isMaskedPhone(phone) && !opened;
  const real = opened ?? phone;
  const text = formatPhoneSafe(real);
  return (
    <span
      className={cn("inline-flex items-center gap-1 tabular", className)}
      data-phone={hidden ? undefined : `+91${real}`}
      data-call-lead={leadId}
      onClickCapture={(e) => {
        if (!leadId) return;
        // Our own tel: link is handled like the Call button; anything else here is the extension's button.
        const own = (e.target as HTMLElement).closest("a[data-own-tel]");
        markCalling(leadId, name ?? "the student", !own);
      }}
    >
      <a
        href={hidden ? "#" : `tel:+91${real}`}
        data-own-tel
        className="hover:underline"
        title={hidden ? "Press to open and call this number" : undefined}
        onClick={(e) => {
          if (!hidden || !leadId) return;
          e.preventDefault();
          void fullPhone(leadId, phone).then((full) => {
            if (full) window.location.href = `tel:+91${full}`;
          });
        }}
      >
        {text}
      </a>
    </span>
  );
}
