"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { answerHelpAction } from "@/app/actions/team";
import { NativeSelect } from "@/components/common/NativeSelect";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** Team leader's reply to one help request: a status and an optional message. */
export function HelpReply({ id, status }: { id: string; status: string }) {
  const [st, setSt] = useState(status === "pending" ? "acknowledged" : status);
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  return (
    <form
      className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-start"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await answerHelpAction({ id, status: st, response: text });
          if (r?.error) toast.error(r.error);
          else {
            toast.success(r?.ok ?? "Updated");
            setText("");
          }
        });
      }}
    >
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={1000} placeholder="Reply or instructions (optional)" className="min-h-0 flex-1" aria-label="Reply" />
      <div className="flex gap-2">
        <NativeSelect value={st} onChange={(e) => setSt(e.target.value)} aria-label="Status" className="w-36">
          <option value="acknowledged">Seen</option>
          <option value="in_progress">In progress</option>
          <option value="resolved">Resolved</option>
          {status === "resolved" ? <option value="pending">Reopen</option> : null}
        </NativeSelect>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Update"}
        </Button>
      </div>
    </form>
  );
}
