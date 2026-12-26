"use client";

import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { toast } from "sonner";
import { moveStageAction } from "@/app/actions/leads";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HeatBadge, PersonAvatar, SourceChip } from "@/components/common/visual";
import { NativeSelect } from "@/components/common/NativeSelect";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { LeadSource } from "@/db/schema";
import { stageColor, stageHue } from "@/lib/ui";
import { cn } from "@/lib/utils";

export type BoardCard = { id: string; name: string; course: string; owner: string; next: string; overdue: boolean; high: boolean; stage: string; source?: LeadSource; score?: number | null };
export type BoardColumn = { key: string; label: string; count: number; outcome?: boolean; tone?: string; asksReason?: boolean; needsReason?: boolean };

/** Kanban of the admission stages. Drag a card, or use its menu (works on phones and keyboards). */
export function Board({ columns, cards, canEdit, reasons }: { columns: BoardColumn[]; cards: BoardCard[]; canEdit: boolean; reasons: string[] }) {
  const [list, move] = useOptimistic(cards, (s, m: { id: string; to: string }) => s.map((c) => (c.id === m.id ? { ...c, stage: m.to } : c)));
  const [, start] = useTransition();
  const [ask, setAsk] = useState<{ id: string; to: string } | null>(null);
  const [reason, setReason] = useState("");
  const send = (id: string, to: string, why?: string) =>
    start(async () => {
      move({ id, to });
      const r = await moveStageAction(id, to, why || null);
      if (r?.error) toast.error(r.error);
      else toast.success(`Moved to ${columns.find((c) => c.key === to)?.label}`);
    });
  // Closing stages ask why first.
  const go = (id: string, to: string) => {
    if (columns.find((c) => c.key === to)?.asksReason) {
      setReason("");
      setAsk({ id, to });
    } else send(id, to);
  };
  const askCol = ask ? columns.find((c) => c.key === ask.to) : undefined;

  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6">
      <div className="flex min-w-max gap-3">
        {columns.map((col) => {
          const here = list.filter((c) => c.stage === col.key);
          return (
            <section
              key={col.key}
              aria-label={col.label}
              style={{ "--h": stageHue(col.key, col.tone)[0] } as React.CSSProperties}
              className={cn("hue-card flex w-[280px] shrink-0 flex-col overflow-hidden rounded-2xl border", col.outcome && "opacity-90")}
              onDragOver={(e) => canEdit && e.preventDefault()}
              onDrop={(e) => {
                const id = e.dataTransfer.getData("text/lead");
                const card = list.find((c) => c.id === id);
                if (id && card && card.stage !== col.key) go(id, col.key);
              }}
            >
              <header className="flex items-center gap-2 border-b px-3 py-2.5" style={{ borderTop: `3px solid ${stageColor(col.key, col.tone)}` }}>
                <span className="size-2.5 rounded-full" style={{ background: stageColor(col.key, col.tone) }} aria-hidden />
                <h2 className="flex-1 truncate text-sm font-semibold">{col.label}</h2>
                <span className="rounded-md bg-card px-1.5 text-xs font-semibold text-muted-foreground tabular shadow-card">{col.count}</span>
              </header>
              <div className="flex max-h-[calc(100vh-14rem)] min-h-24 flex-col gap-2 overflow-y-auto p-2">
                {here.map((c) => (
                  <article
                    key={c.id}
                    draggable={canEdit}
                    onDragStart={(e) => e.dataTransfer.setData("text/lead", c.id)}
                    className={cn(
                      "group rounded-lg border bg-card p-3 shadow-card transition-shadow hover:shadow-pop",
                      canEdit && "cursor-grab active:cursor-grabbing",
                    )}
                  >
                    <div className="flex items-start gap-2.5">
                      <PersonAvatar name={c.name} size={28} />
                      <div className="min-w-0 flex-1">
                        <Link href={`/leads/${c.id}`} className="line-clamp-1 text-sm font-medium hover:underline">
                          {c.name}
                        </Link>
                        <p className="truncate text-xs text-muted-foreground">{c.course || "Course not given"}</p>
                      </div>
                      {canEdit ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-xs" aria-label={`Move ${c.name}`} className="opacity-60 group-hover:opacity-100">
                              <MoreHorizontal />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
                            <DropdownMenuLabel>Move to</DropdownMenuLabel>
                            {columns
                              .filter((x) => x.key !== c.stage)
                              .map((x) => (
                                <DropdownMenuItem key={x.key} onSelect={() => go(c.id, x.key)}>
                                  <span className="size-2 rounded-full" style={{ background: stageColor(x.key, x.tone) }} aria-hidden />
                                  {x.label}
                                </DropdownMenuItem>
                              ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      {c.source ? <SourceChip source={c.source} className="max-w-full" /> : null}
                      {c.high ? <span className="rounded bg-brand-soft px-1.5 text-[11px] font-semibold">High</span> : null}
                      {c.score != null ? <HeatBadge score={c.score} className="px-1.5 text-[11px]" /> : null}
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2 border-t pt-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                        {c.owner !== "Unassigned" ? <PersonAvatar name={c.owner} size={18} /> : null}
                        <span className="truncate">{c.owner.split(" ")[0]}</span>
                      </span>
                      {c.next ? (
                        <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap tabular", c.overdue ? "bg-danger-soft text-destructive" : "bg-muted text-muted-foreground")}>
                          {c.next}
                        </span>
                      ) : null}
                    </div>
                  </article>
                ))}
                {here.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">Drop a student here</p> : null}
                {col.count > here.length && here.length > 0 ? (
                  <Link href={`/leads?stage=${col.key}`} className="px-1 py-1 text-xs font-medium text-info hover:underline">
                    See all {col.count}
                  </Link>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
      <Dialog open={!!ask} onOpenChange={(o) => !o && setAsk(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Move to {askCol?.label}</DialogTitle>
            <DialogDescription>Why is this student closing? It shows on Reports so you can see why leads are lost.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (ask) send(ask.id, ask.to, reason);
              setAsk(null);
            }}
            className="flex flex-col gap-4"
          >
            <NativeSelect value={reason} onChange={(e) => setReason(e.target.value)} required={askCol?.needsReason} aria-label="Reason">
              <option value="">{askCol?.needsReason ? "Pick a reason" : "Pick a reason (optional)"}</option>
              {reasons.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </NativeSelect>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setAsk(null)}>
                Cancel
              </Button>
              <Button type="submit">Move</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
