"use client";

import { useEffect, useState, useTransition } from "react";
import { LifeBuoy } from "lucide-react";
import { toast } from "sonner";
import { escalateLeadAction } from "@/app/actions/team";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { HELP_KINDS } from "@/lib/defaults";

/** Ask the team leader for help with a difficult student; they answer from their Help Requests queue. */
export function EscalateDialog({ leadId, name, openOnLoad = false, defaultKind }: { leadId: string; name: string; openOnLoad?: boolean; defaultKind?: string }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState(defaultKind ?? "");
  const [urgent, setUrgent] = useState(false);
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  // Opened straight after a call saved as "Needs senior help".
  useEffect(() => {
    if (!openOnLoad) return;
    const t = setTimeout(() => setOpen(true), 0);
    return () => clearTimeout(t);
  }, [openOnLoad]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5">
          <LifeBuoy /> Ask for help
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ask for help with {name}</DialogTitle>
          <DialogDescription>Your team leader sees it in their help queue and replies. You get a notification when they answer, and it&apos;s saved in the student&apos;s history.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Field label="What do you need?">
            <NativeSelect value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="" disabled>
                Pick one
              </option>
              {HELP_KINDS.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Details">
            <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={500} rows={4} placeholder="e.g. Wants a fee discount and asks to talk to a senior" />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} className="size-4 accent-[var(--primary)]" />
            Urgent (also marks the student high priority)
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            disabled={pending || !kind || text.trim().length < 5}
            onClick={() =>
              start(async () => {
                const r = await escalateLeadAction({ leadId, kind, note: text, urgent });
                if (r?.error) toast.error(r.error);
                else {
                  toast.success(r?.ok ?? "Sent");
                  setText("");
                  setUrgent(false);
                  setOpen(false);
                }
              })
            }
          >
            {pending ? "Sending…" : "Send"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
