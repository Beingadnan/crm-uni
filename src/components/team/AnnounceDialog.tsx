"use client";

import { useState, useTransition } from "react";
import { Megaphone } from "lucide-react";
import { toast } from "sonner";
import { announceAction } from "@/app/actions/team";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

/** A short message to everyone or one team; it arrives as a notification. */
export function AnnounceDialog({
  everyone,
  teams,
  edit,
  trigger,
}: {
  everyone: boolean;
  teams: { id: string; name: string }[];
  /** Change an announcement already sent. */
  edit?: { id: string; title: string; body: string | null; priority: string; expiresAt: string | null };
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(everyone ? "" : (teams[0]?.id ?? ""));
  const [title, setTitle] = useState(edit?.title ?? "");
  const [body, setBody] = useState(edit?.body ?? "");
  const [priority, setPriority] = useState(edit?.priority ?? "normal");
  const [expires, setExpires] = useState(edit?.expiresAt ? edit.expiresAt.slice(0, 10) : "");
  const [pending, start] = useTransition();
  if (!everyone && !teams.length) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="sm" variant="secondary" className="gap-1.5">
            <Megaphone /> Announcement
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{edit ? "Edit announcement" : "Send an announcement"}</DialogTitle>
          <DialogDescription>Everyone you pick gets it in their notifications.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await announceAction({ teamId: to, title, body, priority, expiresAt: expires ? new Date(`${expires}T23:59:00+05:30`).toISOString() : undefined, id: edit?.id });
              if (r?.error) toast.error(r.error);
              else {
                toast.success(r?.ok ?? "Sent");
                if (!edit) {
                  setTitle("");
                  setBody("");
                  setPriority("normal");
                  setExpires("");
                }
                setOpen(false);
              }
            });
          }}
        >
          {!edit ? (
          <Field label="To">
            <NativeSelect value={to} onChange={(e) => setTo(e.target.value)}>
              {everyone ? <option value="">Everyone</option> : null}
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Priority">
              <NativeSelect value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="normal">Normal</option>
                <option value="important">Important</option>
                <option value="urgent">Urgent</option>
              </NativeSelect>
            </Field>
            <Field label="Show until" hint="optional">
              <Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
            </Field>
          </div>
          <Field label="Title">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} maxLength={120} placeholder="e.g. New Amity fee structure for January" />
          </Field>
          <Field label="Message" hint="optional">
            <Textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} rows={4} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || title.trim().length < 3}>
              {pending ? "Saving…" : edit ? "Save" : "Send"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
