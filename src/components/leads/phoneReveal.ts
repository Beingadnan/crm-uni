"use client";

import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { revealPhoneAction } from "@/app/actions/leads";
import { isMaskedPhone } from "@/lib/format";

/**
 * For people who see numbers hidden: a number fetched by pressing Call or WhatsApp stays shown on
 * the page for 2 minutes (so the Quick Call extension can pick it up), then hides again.
 */
const SHOW_MS = 120_000;
const shown = new Map<string, { phone: string; until: number }>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useShownPhone(leadId: string | undefined, which: "phone" | "whatsapp" = "phone") {
  return useSyncExternalStore(
    subscribe,
    () => {
      const r = leadId ? shown.get(`${leadId}:${which}`) : undefined;
      return r && r.until > Date.now() ? r.phone : null;
    },
    () => null,
  );
}

/** The full number: as given when not hidden, else fetched (and logged) from the server. */
export async function fullPhone(leadId: string, phone: string, which: "phone" | "whatsapp" = "phone"): Promise<string | null> {
  if (!isMaskedPhone(phone)) return phone;
  const key = `${leadId}:${which}`;
  const have = shown.get(key);
  if (have && have.until > Date.now()) return have.phone;
  const r = await revealPhoneAction(leadId, which);
  if (!r.phone) {
    toast.error(r.error ?? "Could not open the number");
    return null;
  }
  shown.set(key, { phone: r.phone, until: Date.now() + SHOW_MS });
  emit();
  window.setTimeout(emit, SHOW_MS + 50);
  return r.phone;
}
