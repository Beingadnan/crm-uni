"use client";

import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteMemberAction } from "@/app/actions/admin";
import { NativeSelect } from "@/components/common/NativeSelect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

/** Owner only. Their students go to the person picked here before the account is removed. */
export function DeleteMemberDialog({ member, openLeads, people }: { member: { id: string; name: string }; openLeads: number; people: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" aria-label={`Delete ${member.name}`}>
          <Trash2 />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {member.name}?</DialogTitle>
          <DialogDescription>
            They won&apos;t be able to sign in again. All their students ({openLeads} open now) and upcoming sessions move to the person you pick. Their past calls and notes stay in each student&apos;s history. This can&apos;t be undone; to pause someone instead, edit them and untick Active.
          </DialogDescription>
        </DialogHeader>
        <NativeSelect value={to} onChange={(e) => setTo(e.target.value)} aria-label="Move their students to">
          <option value="">Move their students to…</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </NativeSelect>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={!to || pending}
            onClick={() =>
              start(async () => {
                const r = await deleteMemberAction(member.id, to);
                if (r?.error) toast.error(r.error);
                else {
                  toast.success(r?.ok ?? "Deleted");
                  setOpen(false);
                }
              })
            }
          >
            {pending ? "Deleting…" : "Delete employee"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
