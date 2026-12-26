"use client";

import { useState, useTransition } from "react";
import { Target } from "lucide-react";
import { toast } from "sonner";
import { saveTargetsAction } from "@/app/actions/targets";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

type Row = { memberId: string; name: string; admissions: number; calls: number; dailyCalls: number; dailyFollowUps: number; applications: number };

/** Monthly admission and call targets for the people a manager looks after. */
export function TargetsEditor({ month, label, rows }: { month: string; label: string; rows: Row[] }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(rows);
  const [pending, start] = useTransition();
  const set = (i: number, k: "admissions" | "calls" | "dailyCalls" | "dailyFollowUps" | "applications", v: string) =>
    setList((l) => l.map((r, j) => (j === i ? { ...r, [k]: Math.min(k === "calls" ? 99_999 : 999, Math.max(0, Math.floor(Number(v) || 0))) } : r)));
  const save = () =>
    start(async () => {
      const r = await saveTargetsAction(month, list.map(({ memberId, admissions, calls, dailyCalls, dailyFollowUps, applications }) => ({ memberId, admissions, calls, dailyCalls, dailyFollowUps, applications })));
      if (r?.error) toast.error(r.error);
      else {
        toast.success(r?.ok ?? "Saved");
        setOpen(false);
      }
    });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setList(rows);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Target /> Set targets
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Targets for {label}</DialogTitle>
          <DialogDescription>Each person sees their own progress on their dashboard. Leave all at 0 for no target.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-2 font-medium">Person</th>
                <th className="w-28 py-2 font-medium">Admissions</th>
                <th className="w-24 py-2 font-medium">Calls a month</th>
                <th className="w-24 py-2 font-medium">Calls a day</th>
                <th className="w-24 py-2 font-medium">Follow-ups a day</th>
                <th className="w-24 py-2 font-medium">Applications a month</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r, i) => (
                <tr key={r.memberId} className="border-t">
                  <td className="py-2 pr-2">{r.name}</td>
                  <td className="py-2 pr-2">
                    <Input type="number" min={0} max={999} inputMode="numeric" value={r.admissions || ""} placeholder="0" onChange={(e) => set(i, "admissions", e.target.value)} aria-label={`Admissions target for ${r.name}`} />
                  </td>
                  <td className="py-2">
                    <Input type="number" min={0} max={99999} inputMode="numeric" value={r.calls || ""} placeholder="0" onChange={(e) => set(i, "calls", e.target.value)} aria-label={`Calls target for ${r.name}`} />
                  </td>
                  <td className="py-2 pl-2">
                    <Input type="number" min={0} max={999} inputMode="numeric" value={r.dailyCalls || ""} placeholder="0" onChange={(e) => set(i, "dailyCalls", e.target.value)} aria-label={`Daily calls target for ${r.name}`} />
                  </td>
                  <td className="py-2 pl-2">
                    <Input type="number" min={0} max={999} inputMode="numeric" value={r.dailyFollowUps || ""} placeholder="0" onChange={(e) => set(i, "dailyFollowUps", e.target.value)} aria-label={`Daily follow-ups target for ${r.name}`} />
                  </td>
                  <td className="py-2 pl-2">
                    <Input type="number" min={0} max={999} inputMode="numeric" value={r.applications || ""} placeholder="0" onChange={(e) => set(i, "applications", e.target.value)} aria-label={`Applications target for ${r.name}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.length ? <p className="py-6 text-center text-sm text-muted-foreground">No one to set targets for.</p> : null}
        </div>
        <DialogFooter>
          <Button onClick={save} disabled={pending || !list.length}>
            {pending ? "Saving…" : "Save targets"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
