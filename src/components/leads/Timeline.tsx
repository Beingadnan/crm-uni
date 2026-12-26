"use client";

import { CalendarDays, FileCheck2, FileText, IndianRupee, Merge, Pencil, Phone, Repeat, Shuffle, Sparkles, StickyNote, TriangleAlert, Zap, type LucideIcon } from "lucide-react";
import { WhatsAppIcon } from "@/components/common/WhatsAppIcon";
import { useState } from "react";
import { PersonAvatar } from "@/components/common/visual";
import { fmtWhen, OUTCOME_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";

type Item = {
  id: string;
  type: string;
  outcome: keyof typeof OUTCOME_LABEL | null;
  body: string | null;
  meta: Record<string, unknown>;
  createdAt: string;
  actor: string;
};

const FILTERS: [string, string, string[]][] = [
  ["all", "All", []],
  ["call", "Calls", ["call"]],
  ["whatsapp", "WhatsApp", ["whatsapp"]],
  ["note", "Notes", ["note"]],
  ["stage", "Stages and follow-ups", ["status_change", "follow_up_set", "follow_up_done"]],
  ["admission", "Admission", ["application", "document", "appointment", "payment"]],
  ["system", "Assignment", ["created", "assigned", "reassigned", "re_enquiry", "sla_breach", "edited", "merged", "automation"]],
];

const ICON: Record<string, LucideIcon> = {
  call: Phone,
  whatsapp: WhatsAppIcon,
  note: StickyNote,
  status_change: Sparkles,
  follow_up_set: Sparkles,
  created: Sparkles,
  assigned: Shuffle,
  reassigned: Shuffle,
  re_enquiry: Repeat,
  sla_breach: TriangleAlert,
  edited: Pencil,
  merged: Merge,
  application: FileText,
  document: FileCheck2,
  appointment: CalendarDays,
  payment: IndianRupee,
  automation: Zap,
};

function title(a: Item) {
  const m = a.meta;
  switch (a.type) {
    case "call":
      return `Call: ${a.outcome ? OUTCOME_LABEL[a.outcome] : ""}${m.summary ? `. ${m.summary}` : ""}${m.from !== m.to && m.toLabel ? `. Now ${m.toLabel}` : ""}${m.durationSec ? ` (${Math.round(Number(m.durationSec) / 60)} min, entered by hand)` : ""}${m.interest ? `. ${m.interest}` : ""}${m.nextAction ? `. Next: ${String(m.nextAction).toLowerCase()}` : ""}`;
    case "whatsapp":
      return "WhatsApp message";
    case "note":
      return "Note";
    case "status_change":
      return "Stage changed";
    case "follow_up_set":
      return `Follow-up set for ${fmtWhen(new Date(String(m.at)))}`;
    case "created":
      return "Enquiry received";
    case "assigned":
    case "reassigned":
      return a.type === "assigned" ? "Assigned" : "Reassigned";
    case "re_enquiry":
      return "Enquired again";
    case "sla_breach":
      return "First call was late";
    case "edited":
      return "Details edited";
    case "merged":
      return "Duplicate merged in";
    case "application":
      return "Application";
    case "document":
      return "Documents";
    case "appointment":
      return "Appointment";
    case "payment":
      return "Fee payment";
    case "automation":
      return "Automation";
    default:
      return a.type;
  }
}

const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
const dayLabel = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
const timeLabel = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });

export function Timeline({ items }: { items: Item[] }) {
  const [f, setF] = useState("all");
  const types = FILTERS.find((x) => x[0] === f)![2];
  const shown = types.length ? items.filter((i) => types.includes(i.type)) : items;
  const now = new Date();
  const today = dayKey.format(now);
  const yesterday = dayKey.format(new Date(now.getTime() - 86_400_000));
  const groups: { key: string; label: string; items: Item[] }[] = [];
  for (const a of shown) {
    const d = new Date(a.createdAt);
    const k = dayKey.format(d);
    let g = groups.find((x) => x.key === k);
    if (!g) groups.push((g = { key: k, label: k === today ? "Today" : k === yesterday ? "Yesterday" : dayLabel.format(d), items: [] }));
    g.items.push(a);
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Show">
        {FILTERS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={f === k}
            onClick={() => setF(k)}
            className={cn(
              "rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
              f === k ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">Nothing here yet.</p> : null}
      {groups.map((g) => (
        <div key={g.key} className="flex flex-col gap-1">
          <p className="sticky top-14 z-[1] -mx-1 bg-card/95 px-1 py-1 text-xs font-semibold text-muted-foreground backdrop-blur">{g.label}</p>
          <ol className="flex flex-col">
            {g.items.map((a, i) => {
              const Icon = ICON[a.type] ?? Sparkles;
              const system = a.actor === "System";
              return (
                <li key={a.id} className="relative flex gap-3 pb-4 last:pb-1">
                  {i < g.items.length - 1 ? <span className="absolute top-9 bottom-0 left-[15px] w-px bg-border" aria-hidden /> : null}
                  <span className="relative shrink-0">
                    {system ? (
                      <span className="grid size-8 place-items-center rounded-full border bg-muted text-muted-foreground" aria-hidden>
                        <Icon className="size-4" />
                      </span>
                    ) : (
                      <PersonAvatar name={a.actor} size={32} />
                    )}
                    {!system ? (
                      <span
                        className={cn(
                          "absolute -right-1 -bottom-1 grid size-4.5 place-items-center rounded-full border-2 border-card bg-muted",
                          a.type === "call" && a.outcome === "spoke" && "bg-success text-white",
                          a.type === "call" && a.outcome !== "spoke" && "bg-warning text-white",
                          a.type === "whatsapp" && "bg-success text-white",
                        )}
                        aria-hidden
                      >
                        <Icon className="size-2.5" />
                      </span>
                    ) : null}
                  </span>
                  <div className="min-w-0 flex-1 pt-0.5">
                    <p className="text-sm">
                      <span className="font-medium">{system ? "" : `${a.actor} `}</span>
                      <span className={system ? "font-medium" : "text-muted-foreground"}>{system ? title(a) : title(a).charAt(0).toLowerCase() + title(a).slice(1)}</span>
                      <span className="ml-2 text-xs text-muted-foreground tabular">{timeLabel.format(new Date(a.createdAt))}</span>
                    </p>
                    {a.body ? <p className="mt-1 rounded-lg bg-muted/60 px-3 py-2 text-sm whitespace-pre-wrap">{a.body}</p> : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </div>
  );
}
