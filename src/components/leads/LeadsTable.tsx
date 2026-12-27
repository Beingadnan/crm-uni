"use client";

import Link from "next/link";
import { PhoneText } from "./PhoneText";
import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { Send } from "lucide-react";
import { bulkPriorityAction, bulkStageAction, bulkTagAction, deleteLeadsAction, previewTeamAssignAction, reassignAction } from "@/app/actions/leads";
import { NativeSelect } from "@/components/common/NativeSelect";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { HeatBadge, PersonAvatar, SourceChip, StagePill, TagChip } from "@/components/common/visual";
import type { LeadSource } from "@/db/schema";
import { cn } from "@/lib/utils";
import { ActionForm } from "@/components/common/ActionForm";

export type Row = {
  id: string;
  ref: number;
  name: string;
  phone: string;
  mobile: string | null;
  /** Given to the counsellor today. */
  newToday?: boolean;
  course: string;
  source: LeadSource;
  campaign: string;
  stage: { key: string; label: string; tone: string };
  owner: string | null;
  team?: string | null;
  lastContact?: string;
  lastCall?: string | null;
  next: string;
  overdue: boolean;
  received: string;
  priority: "urgent" | "high" | "medium" | "low";
  repeats: number;
  /** Null for closed and never-called leads. */
  score: number | null;
  closed: boolean;
  tags: string[];
  reason: string | null;
};

export type StageOpt = { key: string; label: string; needsReason: boolean; closes: boolean };


function Bulk({
  selected,
  people,
  stages,
  reasons,
  tags,
  canAssign,
  canEdit,
  canDelete,
  onDone,
  teams = [],
  canCampaign = false,
}: {
  canCampaign?: boolean;
  teams?: { id: string; name: string }[];
  selected: string[];
  people: { id: string; label: string }[];
  stages: StageOpt[];
  reasons: string[];
  tags: string[];
  canAssign: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onDone: () => void;
}) {
  const wrap = <T,>(fn: (p: T, f: FormData) => Promise<T>) => async (p: T, f: FormData) => {
    const r = await fn(p, f);
    onDone();
    return r;
  };
  const [a, actA, pA] = useActionState(wrap(reassignAction), null);
  const [b, actB, pB] = useActionState(wrap(bulkStageAction), null);
  const [c, actC, pC] = useActionState(wrap(deleteLeadsAction), null);
  const [d, actD, pD] = useActionState(wrap(bulkPriorityAction), null);
  const [e, actE, pE] = useActionState(wrap(bulkTagAction), null);
  const [to, setTo] = useState("");
  const toStage = stages.find((x) => x.key === to);
  const [giveTo, setGiveTo] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const pickGive = async (v: string) => {
    setGiveTo(v);
    setPreview(null);
    if (!v.startsWith("team:") || !selected.length) return;
    const r = await previewTeamAssignAction(selected, v.slice(5));
    if ("error" in r && r.error) setPreview(r.error);
    else if ("people" in r && r.people)
      setPreview(
        `${r.people.filter((p) => p.gets).map((p) => `${p.name.split(" ")[0]} +${p.gets} (has ${p.open})`).join(", ") || "No one can take leads"}${r.excluded?.length ? `. Left out: ${r.excluded.join(", ")}` : ""}`,
      );
  };
  useToastState(e);
  useToastState(d);
  useToastState(a);
  useToastState(b);
  useToastState(c);
  const hidden = selected.map((id) => <input key={id} type="hidden" name="leadId" value={id} />);
  const router = useRouter();
  return (
    <div className="sticky top-16 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-primary/20 bg-card p-2.5 shadow-pop">
      <span className="rounded-md bg-primary px-2 py-1 text-xs font-semibold text-primary-foreground tabular">{selected.length} selected</span>
      {canCampaign ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            try {
              sessionStorage.setItem("outreach.pickedLeads", JSON.stringify(selected));
            } catch {}
            router.push("/outreach/new?picked=1");
          }}
        >
          <Send className="size-4" aria-hidden /> Send campaign
        </Button>
      ) : null}
      {canAssign ? (
        <ActionForm action={actA} state={a} className="flex items-center gap-2">
          {hidden}
          <NativeSelect name="to" required value={giveTo} onChange={(ev) => pickGive(ev.target.value)} className="w-56" aria-label="Give to">
            <option value="" disabled>
              Give to…
            </option>
            <option value="auto">Next in turn (automatic)</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            {teams.length ? (
              <optgroup label="Share across a team (by workload)">
                {teams.map((t) => (
                  <option key={t.id} value={`team:${t.id}`}>
                    {t.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </NativeSelect>
          <NativeSelect name="reason" defaultValue="" className="w-48" aria-label="Reason">
            <option value="">Reason (optional)</option>
            {["Counsellor on leave", "Counsellor overloaded", "Student asked for someone else", "Needs a senior counsellor", "Counsellor left", "Team change"].map((r) => (
              <option key={r}>{r}</option>
            ))}
          </NativeSelect>
          <Button size="sm" variant="outline" disabled={pA || !selected.length}>
            Assign
          </Button>
          {preview ? <span className="max-w-md text-xs text-muted-foreground" role="status">Preview: {preview}</span> : null}
        </ActionForm>
      ) : null}
      {canEdit ? (
        <ActionForm action={actB} state={b} className="flex items-center gap-2">
          {hidden}
          <NativeSelect name="statusKey" required value={to} onChange={(ev) => setTo(ev.target.value)} className="w-56" aria-label="Move to stage">
            <option value="" disabled>
              Move to stage…
            </option>
            {stages.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
          {toStage?.closes ? (
            <NativeSelect name="closeReason" required={toStage.needsReason} defaultValue="" className="w-56" aria-label="Why are they closing?">
              <option value="">{toStage.needsReason ? "Why? (needed)" : "Why? (optional)"}</option>
              {reasons.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </NativeSelect>
          ) : null}
          <Button size="sm" variant="outline" disabled={pB || !selected.length}>
            Change
          </Button>
        </ActionForm>
      ) : null}
      {canEdit ? (
        <ActionForm action={actD} state={d} className="flex items-center gap-2">
          {hidden}
          <NativeSelect name="priority" required defaultValue="" className="w-36" aria-label="Set priority">
            <option value="" disabled>
              Priority…
            </option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </NativeSelect>
          <Button size="sm" variant="outline" disabled={pD || !selected.length}>
            Set
          </Button>
        </ActionForm>
      ) : null}
      {canEdit && tags.length ? (
        <ActionForm action={actE} state={e} className="flex items-center gap-2">
          {hidden}
          <NativeSelect name="tag" required defaultValue="" className="w-44" aria-label="Tag">
            <option value="" disabled>
              Tag…
            </option>
            {tags.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </NativeSelect>
          <Button size="sm" variant="outline" name="mode" value="add" disabled={pE || !selected.length}>
            Add
          </Button>
          <Button size="sm" variant="ghost" name="mode" value="remove" disabled={pE || !selected.length}>
            Remove
          </Button>
        </ActionForm>
      ) : null}
      {canDelete ? (
        <Dialog>
          <DialogTrigger asChild>
            <Button size="sm" variant="ghost" className="text-destructive" disabled={!selected.length}>
              Delete…
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete {selected.length} leads?</DialogTitle>
              <DialogDescription>Their whole history goes too. This can&apos;t be undone. The deletion is written to the audit log.</DialogDescription>
            </DialogHeader>
            <ActionForm action={actC} state={c} className="flex flex-col gap-3">
              {hidden}
              <label className="text-sm">
                Type <b>DELETE</b> to confirm
                <Input name="confirm" autoComplete="off" className="mt-1" />
              </label>
              <DialogFooter>
                <Button type="submit" variant="destructive" disabled={pC}>
                  Delete for good
                </Button>
              </DialogFooter>
            </ActionForm>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

export function LeadsTable({
  rows,
  showOwner,
  people,
  teams = [],
  stages,
  canAssign,
  canEdit,
  canDelete,
  reasons,
  tags,
  showSource = false,
  canCampaign = false,
}: {
  canCampaign?: boolean;
  teams?: { id: string; name: string }[];
  showSource?: boolean;
  rows: Row[];
  showOwner: boolean;
  people: { id: string; label: string }[];
  stages: StageOpt[];
  reasons: string[];
  tags: string[];
  canAssign: boolean;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const [sel, setSel] = useState<string[]>([]);
  const bulk = canAssign || canEdit || canDelete || canCampaign;
  const all = rows.length > 0 && sel.length === rows.length;
  return (
    <div className="flex flex-col gap-3">
      {bulk && sel.length ? (
        <Bulk teams={teams} selected={sel} people={people} stages={stages} reasons={reasons} tags={tags} canAssign={canAssign} canEdit={canEdit} canDelete={canDelete} canCampaign={canCampaign} onDone={() => setSel([])} />
      ) : null}
      <div className="overflow-hidden rounded-xl border bg-card shadow-card">
        <Table>
          <TableHeader className="bg-muted/50">
            <TableRow className="hover:bg-transparent">
              {bulk ? (
                <TableHead className="w-10 pl-4">
                  <Checkbox
                    checked={all ? true : sel.length ? "indeterminate" : false}
                    onCheckedChange={(v) => setSel(v ? rows.map((r) => r.id) : [])}
                    aria-label="Select all on this page"
                  />
                </TableHead>
              ) : null}
              <TableHead className="text-xs">Student</TableHead>
              <TableHead className="text-xs">Course</TableHead>
              <TableHead className="text-xs">Stage</TableHead>
              {showSource ? <TableHead className="text-xs">Source</TableHead> : null}
              {showOwner ? <TableHead className="text-xs">Counsellor</TableHead> : null}
              <TableHead className="text-xs">Next follow-up</TableHead>
              <TableHead className="pr-4 text-right text-xs">Received</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} data-state={sel.includes(r.id) ? "selected" : undefined} className="group">
                {bulk ? (
                  <TableCell className="pl-4">
                    <Checkbox
                      checked={sel.includes(r.id)}
                      onCheckedChange={(v) => setSel((s) => (v ? [...s, r.id] : s.filter((x) => x !== r.id)))}
                      aria-label={`Select ${r.name}`}
                    />
                  </TableCell>
                ) : null}
                <TableCell className="py-2.5">
                  <div className="flex items-center gap-3">
                    <PersonAvatar name={r.name} size={32} />
                    <div className="min-w-0">
                      <Link href={`/leads/${r.id}`} className="font-medium hover:underline">
                        {r.name}
                      </Link>
                      {r.newToday ? <span className="ml-1.5 rounded bg-info-soft px-1 text-[11px] font-semibold text-foreground">New today</span> : null}
                      {r.priority === "urgent" || r.priority === "high" ? <span className={cn("ml-1.5 rounded px-1 text-[11px] font-semibold", r.priority === "urgent" ? "bg-destructive text-white" : "bg-brand-soft")}>{r.priority === "urgent" ? "Urgent" : "High"}</span> : null}
                      {r.repeats > 1 ? <span className="ml-1.5 text-[11px] text-muted-foreground">{r.repeats}× enquired</span> : null}
                      <div className="text-xs text-muted-foreground tabular">
                        #{r.ref}, {r.mobile ? <PhoneText phone={r.mobile} leadId={r.id} name={r.name} /> : r.phone || "no number"}
                      </div>
                      {r.tags.length ? (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {r.tags.slice(0, 3).map((t) => (
                            <TagChip key={t} tag={t} className="px-1.5 text-[11px]" />
                          ))}
                          {r.tags.length > 3 ? <span className="text-[11px] text-muted-foreground">+{r.tags.length - 3}</span> : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </TableCell>
                <TableCell className="max-w-44 truncate text-sm">{r.course || <span className="text-muted-foreground">Not given</span>}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StagePill stageKey={r.stage.key} label={r.stage.label} tone={r.stage.tone} />
                    {r.score !== null ? <HeatBadge score={r.score} /> : null}
                  </div>
                  {r.reason ? <div className="mt-0.5 max-w-48 truncate text-[11px] text-muted-foreground">{r.reason}</div> : null}
                  {!r.reason && r.lastCall ? <div className="mt-0.5 text-[11px] text-muted-foreground">Last call: {r.lastCall.toLowerCase()}</div> : null}
                </TableCell>
                {showSource ? (
                <TableCell className="max-w-48">
                  <SourceChip source={r.source} />
                  {r.campaign ? <div className="mt-0.5 truncate pl-6.5 text-[11px] text-muted-foreground">{r.campaign}</div> : null}
                </TableCell>
                ) : null}
                {showOwner ? (
                  <TableCell className="whitespace-nowrap text-sm">
                    {r.owner ? (
                      <span className="inline-flex items-center gap-2">
                        <PersonAvatar name={r.owner} size={22} /> {r.owner.split(" ")[0]}
                        {r.team ? <span className="text-xs text-muted-foreground">{r.team}</span> : null}
                      </span>
                    ) : (
                      <span className="rounded-md bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-warning">Waiting</span>
                    )}
                  </TableCell>
                ) : null}
                <TableCell className="whitespace-nowrap">
                  {r.next ? (
                    <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-medium tabular", r.overdue ? "bg-danger-soft text-destructive" : "bg-muted text-muted-foreground")}>
                      {r.next}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">{r.closed ? "Closed" : "Not set"}</span>
                  )}
                  {r.lastContact ? <div className="mt-0.5 text-[11px] text-muted-foreground">Last contact {r.lastContact}</div> : null}
                </TableCell>
                <TableCell className="pr-4 text-right text-xs whitespace-nowrap text-muted-foreground">{r.received}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {rows.length === 0 ? <p className="p-10 text-center text-sm text-muted-foreground">No students match this view.</p> : null}
      </div>
    </div>
  );
}
