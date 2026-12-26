"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { toast } from "sonner";
import { commentTaskAction, editTaskAction, setTaskStatusAction } from "@/app/actions/tasks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TASK_STATUS_LABEL, type TaskStatus } from "@/lib/taskMeta";
import { cn } from "@/lib/utils";

export type TaskRow = {
  id: string;
  ref: number;
  title: string;
  note: string | null;
  dueAt: string;
  status: TaskStatus;
  priority: "urgent" | "high" | "medium" | "low";
  category: string | null;
  blocker: string | null;
  recurrence: string | null;
  leadId: string | null;
  leadName: string | null;
  assignee: string | null;
  assigneeId: string;
  from: string | null;
  canCancel: boolean;
  canEdit: boolean;
  comments: { body: string; at: string; author: string }[];
  /** Not finished and past due when the page was loaded. */
  late: boolean;
};

const fmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const short = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const ACTIVE: TaskStatus[] = ["open", "in_progress", "waiting", "blocked"];
const toLocal = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 16);

/** Tasks with one-tap status changes, comments, and (for the giver or a manager) quick edits. */
export function TaskList({
  rows,
  showAssignee = false,
  empty,
  people = [],
}: {
  rows: TaskRow[];
  showAssignee?: boolean;
  empty: string;
  /** People a manager may hand the task to. */
  people?: { id: string; name: string }[];
}) {
  const [list, patch] = useOptimistic(rows, (s, m: { id: string; status: TaskStatus }) => s.map((t) => (t.id === m.id ? { ...t, status: m.status } : t)));
  const [, start] = useTransition();
  const [openId, setOpenId] = useState<string | null>(null);
  const go = (id: string, status: TaskStatus, why?: string) =>
    start(async () => {
      patch({ id, status });
      const r = await setTaskStatusAction(id, status, why);
      if (r?.error) toast.error(r.error);
      else if (r?.ok) toast.success(r.ok);
    });
  const ask = (id: string, status: "blocked" | "waiting") => {
    const why = window.prompt(status === "blocked" ? "What is blocking it?" : "Who or what are you waiting for?");
    if (why?.trim()) go(id, status, why.trim());
  };
  if (!list.length) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="flex flex-col divide-y">
      {list.map((t) => {
        const active = ACTIVE.includes(t.status);
        const late = active && t.late;
        const expanded = openId === t.id;
        return (
          <li key={t.id} className="py-3">
            <div className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={t.status === "done"}
                disabled={t.status === "cancelled"}
                onChange={(e) => go(t.id, e.target.checked ? "done" : "open")}
                className="mt-1 size-4 shrink-0 accent-[var(--primary)]"
                aria-label={`Mark "${t.title}" ${t.status === "done" ? "not done" : "done"}`}
              />
              <div className="min-w-0 flex-1">
                <p className={cn("text-sm font-medium", !active && "text-muted-foreground line-through")}>
                  {t.priority === "urgent" || t.priority === "high" ? <span className={cn("mr-1.5 rounded px-1.5 text-[11px] font-semibold no-underline", t.priority === "urgent" ? "bg-destructive text-white" : "bg-brand-soft")}>{t.priority === "urgent" ? "Urgent" : "High"}</span> : null}
                  {t.title}
                </p>
                {t.note ? <p className="text-xs text-muted-foreground">{t.note}</p> : null}
                {t.blocker && (t.status === "blocked" || t.status === "waiting") ? (
                  <p className={cn("mt-0.5 text-xs font-medium", t.status === "blocked" ? "text-destructive" : "text-warning")}>
                    {TASK_STATUS_LABEL[t.status]}: {t.blocker}
                  </p>
                ) : null}
                <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span className="tabular">T-{t.ref}</span>
                  <span className={cn(late && "font-medium text-destructive")}>
                    {late ? "Overdue, was due " : "Due "}
                    {fmt.format(new Date(t.dueAt))}
                  </span>
                  {t.category ? <span>{t.category}</span> : null}
                  {t.recurrence ? <span>Repeats {t.recurrence}</span> : null}
                  {t.leadId ? (
                    <Link href={`/leads/${t.leadId}`} className="hover:underline">
                      Student: {t.leadName}
                    </Link>
                  ) : null}
                  {t.status === "in_progress" ? <span className="font-medium text-info">In progress</span> : null}
                  {showAssignee && t.assignee ? <span>For {t.assignee}</span> : null}
                  {t.from ? <span>From {t.from}</span> : null}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap justify-end gap-1">
                {t.status === "open" || t.status === "waiting" || t.status === "blocked" ? (
                  <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => go(t.id, "in_progress")}>
                    {t.status === "open" ? "Start" : "Resume"}
                  </Button>
                ) : null}
                <Button variant="ghost" size="sm" className="h-7 text-xs" aria-expanded={expanded} onClick={() => setOpenId(expanded ? null : t.id)}>
                  {t.comments.length ? `Notes (${t.comments.length})` : "More"}
                </Button>
              </div>
            </div>
            {expanded ? <TaskMore t={t} people={people} active={active} onStatus={go} onAsk={ask} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

function TaskMore({
  t,
  people,
  active,
  onStatus,
  onAsk,
}: {
  t: TaskRow;
  people: { id: string; name: string }[];
  active: boolean;
  onStatus: (id: string, s: TaskStatus) => void;
  onAsk: (id: string, s: "blocked" | "waiting") => void;
}) {
  const [pending, start] = useTransition();
  const [text, setText] = useState("");
  const [due, setDue] = useState(toLocal(t.dueAt));
  const [who, setWho] = useState(t.assigneeId);
  const comment = () =>
    start(async () => {
      const r = await commentTaskAction(t.id, text);
      if (r?.error) toast.error(r.error);
      else {
        toast.success(r?.ok ?? "Saved");
        setText("");
      }
    });
  const save = () =>
    start(async () => {
      const r = await editTaskAction(t.id, { dueAt: new Date(`${due}:00+05:30`).toISOString(), ...(who !== t.assigneeId ? { assigneeId: who } : {}) });
      if (r?.error) toast.error(r.error);
      else toast.success(r?.ok ?? "Saved");
    });
  return (
    <div className="mt-3 ml-7 flex flex-col gap-3 rounded-lg bg-muted/50 p-3">
      {active ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onAsk(t.id, "waiting")}>
            Waiting for reply
          </Button>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onAsk(t.id, "blocked")}>
            Blocked
          </Button>
          {t.canCancel ? (
            <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" onClick={() => onStatus(t.id, "cancelled")}>
              Cancel task
            </Button>
          ) : null}
        </div>
      ) : null}
      {t.canEdit && active ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Due
            <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} className="h-8 w-52" />
          </label>
          {people.length > 1 ? (
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              For
              <select value={who} onChange={(e) => setWho(e.target.value)} className="h-8 rounded-md border bg-background px-2 text-sm text-foreground">
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <Button size="sm" variant="outline" className="h-8" disabled={pending} onClick={save}>
            Save changes
          </Button>
        </div>
      ) : null}
      {t.comments.length ? (
        <ul className="flex flex-col gap-1.5 text-xs">
          {t.comments.map((c, i) => (
            <li key={i}>
              <b>{c.author}</b> <span className="text-muted-foreground">{short.format(new Date(c.at))}</span>: {c.body}
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) comment();
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder={t.canEdit ? "Add a note or instruction" : "Add a note, or ask for a new date"} className="h-8" aria-label="Comment" />
        <Button size="sm" className="h-8" disabled={pending || !text.trim()}>
          Add
        </Button>
      </form>
    </div>
  );
}
