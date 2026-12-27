"use client";

import { useActionState } from "react";
import { Pause, Play, Trash2, X } from "lucide-react";
import { addOptOutAction, campaignControlAction, removeOptOutAction } from "@/app/actions/outreach";
import { ActionForm } from "@/components/common/ActionForm";
import { NativeSelect } from "@/components/common/NativeSelect";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

export function CampaignControls({ id, status, name }: { id: string; status: string; name: string }) {
  const [s, act, pending] = useActionState(campaignControlAction, null);
  useToastState(s);
  const live = status === "sending" || status === "scheduled";
  if (!live && status !== "paused") return null;
  return (
    <div className="flex flex-wrap gap-2">
      <ActionForm action={act} state={s}>
        <input type="hidden" name="id" value={id} />
        {live ? (
          <Button type="submit" name="op" value="pause" variant="secondary" size="sm" disabled={pending}>
            <Pause className="size-4" aria-hidden /> Pause
          </Button>
        ) : (
          <Button type="submit" name="op" value="resume" variant="secondary" size="sm" disabled={pending}>
            <Play className="size-4" aria-hidden /> Resume
          </Button>
        )}
      </ActionForm>
      <Dialog>
        <DialogTrigger asChild>
          <Button variant="ghost" size="sm" className="text-white hover:bg-white/15 hover:text-white">
            <X className="size-4" aria-hidden /> Cancel campaign
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel &ldquo;{name}&rdquo;?</DialogTitle>
            <DialogDescription>Messages not sent yet won&apos;t go out. What was already sent stays recorded. This can&apos;t be undone.</DialogDescription>
          </DialogHeader>
          <ActionForm action={act} state={s}>
            <input type="hidden" name="id" value={id} />
            <DialogFooter>
              <Button type="submit" name="op" value="cancel" variant="destructive" disabled={pending}>
                Cancel campaign
              </Button>
            </DialogFooter>
          </ActionForm>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function AddOptOut() {
  const [s, act, pending] = useActionState(addOptOutAction, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="grid gap-3 rounded-2xl border bg-card p-4 sm:grid-cols-[minmax(0,1fr)_10rem_minmax(0,1fr)_auto] sm:items-end">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="o-address">Email or mobile</Label>
        <Input id="o-address" name="address" required maxLength={200} placeholder="name@example.com or 98765 43210" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="o-channel">Stop</Label>
        <NativeSelect id="o-channel" name="channel" defaultValue="all">
          <option value="all">Everything</option>
          <option value="email">Email</option>
          <option value="whatsapp">WhatsApp</option>
          <option value="sms">SMS</option>
          <option value="voice">Voice calls</option>
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="o-reason">Reason (optional)</Label>
        <Input id="o-reason" name="reason" maxLength={200} placeholder="e.g. Asked on the phone" />
      </div>
      <Button type="submit" disabled={pending}>
        Add
      </Button>
    </ActionForm>
  );
}

export function RemoveOptOut({ id, address }: { id: string; address: string }) {
  const [s, act, pending] = useActionState(removeOptOutAction, null);
  useToastState(s);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Remove opt-out for ${address}`}>
          <Trash2 className="size-4" aria-hidden />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove the opt-out for {address}?</DialogTitle>
          <DialogDescription>
            This deletes their opt-out permanently, and they can get campaigns again. Only do this if they asked to hear from you again.
          </DialogDescription>
        </DialogHeader>
        <ActionForm action={act} state={s}>
          <input type="hidden" name="id" value={id} />
          <DialogFooter>
            <Button type="submit" variant="destructive" disabled={pending}>
              Remove opt-out
            </Button>
          </DialogFooter>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}
