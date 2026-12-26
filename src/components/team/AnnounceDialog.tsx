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
export function AnnounceDialog({ everyone, teams }: { everyone: boolean; teams: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(everyone ? "" : (teams[0]?.id ?? ""));
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pending, start] = useTransition();
  if (!everyone && !teams.length) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="secondary" className="gap-1.5">
          <Megaphone /> Announcement
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send an announcement</DialogTitle>
          <DialogDescription>Everyone you pick gets it in their notifications.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await announceAction({ teamId: to, title, body });
              if (r?.error) toast.error(r.error);
              else {
                toast.success(r?.ok ?? "Sent");
                setTitle("");
                setBody("");
                setOpen(false);
              }
            });
          }}
        >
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
              {pending ? "Sending…" : "Send"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
