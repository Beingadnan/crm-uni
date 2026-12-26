"use client";

import { useState, useTransition } from "react";
import { ListPlus } from "lucide-react";
import { toast } from "sonner";
import { createTaskAction } from "@/app/actions/tasks";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { istAtLocal } from "@/components/leads/FollowUpPicker";
import { TASK_CATEGORIES } from "@/lib/taskMeta";

const TEMPLATES = [
  { title: "Collect the student's documents", category: "Documents", note: "Get every pending document on the checklist." },
  { title: "Review the application before submitting", category: "Application", note: "" },
  { title: "Admission follow-up", category: "Admission", note: "Check fee payment and the university's confirmation." },
  { title: "Daily team review", category: "Team meeting", note: "" },
  { title: "Train a new counsellor", category: "Training", note: "" },
];

/** Give a task to yourself or someone you manage, optionally about one student. */
export function TaskDialog({
  leadId,
  leadName,
  people,
  meId,
  defaultAssignee,
  trigger,
  teams = [],
  initialTitle,
}: {
  /** Opens the dialog straight away with this title (e.g. from an announcement). */
  initialTitle?: string;
  leadId?: string;
  leadName?: string;
  people: { id: string; name: string }[];
  meId: string;
  defaultAssignee?: string;
  trigger?: React.ReactNode;
  /** Teams this person may give a task to all at once. */
  teams?: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(!!initialTitle);
  const [pending, start] = useTransition();
  const [form, setForm] = useState({ title: initialTitle ?? "", note: "", assigneeId: defaultAssignee ?? meId, due: istAtLocal(1, 11), priority: "medium", category: "", recurrence: "" });
  const pickTemplate = (name: string) => {
    const t = TEMPLATES.find((x) => x.title === name);
    if (t) setForm((f) => ({ ...f, title: t.title, category: t.category, note: t.note }));
  };
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = () =>
    start(async () => {
      const r = await createTaskAction({
        title: form.title,
        note: form.note || undefined,
        leadId: leadId ?? null,
        ...(form.assigneeId.startsWith("team:") ? { teamId: form.assigneeId.slice(5) } : { assigneeId: form.assigneeId }),
        category: form.category || null,
        recurrence: form.recurrence || null,
        dueAt: new Date(`${form.due}:00+05:30`).toISOString(),
        priority: form.priority,
      });
      if (r?.error) toast.error(r.error);
      else {
        toast.success(r?.ok ?? "Saved");
        setOpen(false);
        setForm((f) => ({ ...f, title: "", note: "" }));
      }
    });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button variant="outline" size="sm" className="gap-1.5">
            <ListPlus /> Task
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{leadName ? `Task about ${leadName}` : "New task"}</DialogTitle>
          <DialogDescription>It shows on the person&apos;s dashboard and Tasks page, with a reminder 15 minutes before it&apos;s due.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          className="flex flex-col gap-3"
        >
          {!leadId ? (
            <Field label="Start from" hint="optional">
              <NativeSelect defaultValue="" onChange={(e) => pickTemplate(e.target.value)}>
                <option value="">A blank task</option>
                {TEMPLATES.map((t) => (
                  <option key={t.title}>{t.title}</option>
                ))}
              </NativeSelect>
            </Field>
          ) : null}
          <Field label="What needs doing">
            <Input value={form.title} onChange={set("title")} required minLength={3} maxLength={160} placeholder="e.g. Send fee structure on WhatsApp" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            {people.length > 1 ? (
              <Field label="For">
                <NativeSelect value={form.assigneeId} onChange={set("assigneeId")}>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.id === meId ? `Me (${p.name})` : p.name}
                    </option>
                  ))}
                  {!leadId && teams.length ? (
                    <optgroup label="Everyone in a team">
                      {teams.map((t) => (
                        <option key={t.id} value={`team:${t.id}`}>
                          {t.name} (each person gets one)
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                </NativeSelect>
              </Field>
            ) : null}
            <Field label="Due">
              <Input type="datetime-local" value={form.due} onChange={set("due")} required />
            </Field>
            <Field label="Priority">
              <NativeSelect value={form.priority} onChange={set("priority")}>
                <option value="urgent">Urgent</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </NativeSelect>
            </Field>
            <Field label="Type" hint="optional">
              <NativeSelect value={form.category} onChange={set("category")}>
                <option value="">None</option>
                {TASK_CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </NativeSelect>
            </Field>
            {!leadId ? (
              <Field label="Repeats" hint="optional">
                <NativeSelect value={form.recurrence} onChange={set("recurrence")}>
                  <option value="">Does not repeat</option>
                  <option value="daily">Every day</option>
                  <option value="weekly">Every week</option>
                  <option value="monthly">Every month</option>
                </NativeSelect>
              </Field>
            ) : null}
          </div>
          <Field label="Details" hint="optional">
            <Textarea value={form.note} onChange={set("note")} rows={3} maxLength={1000} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || form.title.trim().length < 3}>
              {pending ? "Saving…" : "Save task"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
