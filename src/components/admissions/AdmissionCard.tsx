"use client";

import { CalendarPlus, Check, Download, FileCheck2, FilePlus2, GraduationCap, ListChecks, Plus, Upload, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  addDocumentAction,
  applicationStatusAction,
  appointmentStatusAction,
  bookAppointmentAction,
  checklistAction,
  confirmAdmissionAction,
  documentStatusAction,
  saveApplicationAction,
} from "@/app/actions/admissions";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { istAtLocal } from "../leads/FollowUpPicker";
import { ActionForm } from "@/components/common/ActionForm";

export type AppRow = {
  id: string;
  university: string;
  course: string;
  intake: string | null;
  campus: string | null;
  appNo: string | null;
  ref: number;
  deadline: string | null;
  feePaise: number | null;
  nextAction: string | null;
  offerType: string | null;
  offerDeadline: string | null;
  studentDecision: string | null;
  status: "draft" | "ready" | "submitted" | "under_review" | "info_requested" | "on_hold" | "accepted" | "rejected" | "withdrawn";
  enrollmentNo: string | null;
  admittedAt: string | null;
  notes: string | null;
  courseId: string | null;
};
export type DocRow = { id: string; name: string; status: "pending" | "received" | "verified" | "rejected"; fileName: string | null; note: string | null; uploadedAt: string | null; versions?: { id: string; fileName: string | null; replacedAt: string }[] };
export type ApptRow = { id: string; kind: string; startsAt: string; durationMin: number; status: "scheduled" | "done" | "cancelled" | "no_show"; owner: string; note: string | null };
export type CourseOpt = { id: string; name: string; university: string; fee: string | null };

const APP_LABEL = { draft: "Started", ready: "Ready to submit", submitted: "Submitted", under_review: "Under review", info_requested: "University asked for more", on_hold: "On hold", accepted: "Offer received", rejected: "Rejected", withdrawn: "Withdrawn" } as const;
const APP_HUE = { draft: 235, ready: 200, submitted: 282, under_review: 50, info_requested: 30, on_hold: 260, accepted: 155, rejected: 20, withdrawn: 260 } as const;
const OFFER_TYPES = ["Confirmed", "Conditional", "Provisional"];
const DECISIONS = ["Shared with student", "Reviewing", "Accepted", "Declined", "Expired"];
const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const DOC_HUE = { pending: 50, received: 235, verified: 155, rejected: 20 } as const;
const DOC_LABEL = { pending: "Pending", received: "Received", verified: "Verified", rejected: "Rejected" } as const;
const KINDS = ["counselling", "call", "visit", "document check", "other"];
const when = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function Pill({ h, children }: { h: number; children: React.ReactNode }) {
  return (
    <span style={{ "--h": h } as React.CSSProperties} className="hue-soft rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap">
      {children}
    </span>
  );
}

export function AdmissionCard(props: {
  leadId: string;
  canEdit: boolean;
  storage: boolean;
  apps: AppRow[];
  docs: DocRow[];
  appts: ApptRow[];
  courses: CourseOpt[];
  intakes: string[];
  campuses: string[];
  people: { id: string; label: string }[];
  feeTotal: number | null;
  admitted: boolean;
  defaultTab?: "apps" | "docs" | "appts";
  /** Confirming admission only shows once the student is applying. */
  canConfirm?: boolean;
  suggest?: { course: string | null; university: string | null; intake: string | null };
}) {
  const verified = props.docs.filter((d) => d.status === "verified").length;
  const upcoming = props.appts.filter((a) => a.status === "scheduled").length;
  return (
    <section id="admission" className="scroll-mt-20 rounded-xl border bg-card p-4 shadow-card sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base">
          <GraduationCap className="size-5 text-primary" aria-hidden /> Admission
        </h2>
        {props.canEdit && !props.admitted && props.canConfirm !== false ? <ConfirmAdmission {...props} /> : null}
      </div>
      <Tabs defaultValue={props.defaultTab ?? "apps"}>
        <TabsList>
          <TabsTrigger value="apps">Applications {props.apps.length ? `· ${props.apps.length}` : ""}</TabsTrigger>
          <TabsTrigger value="docs">
            Documents {props.docs.length ? `${verified}/${props.docs.length}` : ""}
          </TabsTrigger>
          <TabsTrigger value="appts">Appointments {upcoming ? `· ${upcoming}` : ""}</TabsTrigger>
        </TabsList>
        <TabsContent value="apps">
          <Applications {...props} />
        </TabsContent>
        <TabsContent value="docs">
          <Documents {...props} />
        </TabsContent>
        <TabsContent value="appts">
          <Appointments {...props} />
        </TabsContent>
      </Tabs>
    </section>
  );
}

/* ---------- Applications ---------- */

function Readiness({ app, docs }: { app: AppRow; docs: DocRow[] }) {
  const today = todayIst();
  const verified = docs.filter((d) => d.status === "verified").length;
  const rejected = docs.filter((d) => d.status === "rejected").length;
  const items = [
    { ok: docs.length > 0 && verified === docs.length, text: docs.length ? `${verified} of ${docs.length} documents verified` : "No document checklist yet" },
    { ok: rejected === 0, text: rejected ? `${rejected} document${rejected === 1 ? "" : "s"} to replace` : "No rejected documents" },
    { ok: !app.deadline || app.deadline >= today, text: app.deadline ? (app.deadline < today ? `Deadline passed (${app.deadline})` : `Deadline ${app.deadline}`) : "No deadline set" },
  ];
  const done = items.filter((i) => i.ok).length;
  const label = done === items.length ? "Ready to submit" : done === 0 ? "Not ready" : "Partly ready";
  return (
    <div className="rounded-lg bg-muted/60 p-2.5 text-xs">
      <p className="mb-1 font-semibold">{label}</p>
      <ul className="flex flex-col gap-0.5">
        {items.map((i) => (
          <li key={i.text} className={cn(i.ok ? "text-muted-foreground" : "font-medium text-destructive")}>
            {i.ok ? "Done: " : "Missing: "}
            {i.text}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Applications({ leadId, apps, docs, canEdit, courses, intakes, campuses, suggest }: Parameters<typeof AdmissionCard>[0]) {
  return (
    <div className="flex flex-col gap-3 pt-2">
      {apps.length === 0 ? <p className="text-sm text-muted-foreground">No application yet. Start one when the student decides on a course.</p> : null}
      {apps.map((a) => (
        <div key={a.id} className="flex flex-col gap-2 rounded-xl border p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-medium">
                {a.course}, {a.university}
              </p>
              <p className="text-xs text-muted-foreground">
                {[`APP-${a.ref}`, a.intake, a.campus, a.appNo ? `App. no. ${a.appNo}` : null, a.enrollmentNo ? `Enrolment no. ${a.enrollmentNo}` : null, a.feePaise ? `Fee ₹${(a.feePaise / 100).toLocaleString("en-IN")}` : null].filter(Boolean).join(", ")}
              </p>
              {a.nextAction ? <p className="text-xs font-medium">Next: {a.nextAction}</p> : null}
              {a.status === "accepted" && (a.offerType || a.studentDecision || a.offerDeadline) ? (
                <p className="text-xs">
                  {[a.offerType ? `${a.offerType} offer` : null, a.offerDeadline ? `reply by ${a.offerDeadline}` : null, a.studentDecision ? `student: ${a.studentDecision.toLowerCase()}` : null].filter(Boolean).join(", ")}
                </p>
              ) : null}
            </div>
            <Pill h={APP_HUE[a.status]}>{APP_LABEL[a.status]}</Pill>
          </div>
          {a.notes ? <p className="text-sm whitespace-pre-wrap">{a.notes}</p> : null}
          {["draft", "ready", "info_requested", "on_hold"].includes(a.status) ? <Readiness app={a} docs={docs} /> : null}
          {canEdit ? (
            <div className="flex flex-wrap gap-1.5">
              {a.status === "draft" ? <StatusBtn id={a.id} status="ready" label="Ready to submit" /> : null}
              {["draft", "ready", "info_requested", "on_hold"].includes(a.status) ? <StatusBtn id={a.id} status="submitted" label="Mark submitted" primary /> : null}
              {a.status === "submitted" ? <StatusBtn id={a.id} status="under_review" label="Under review" /> : null}
              {["submitted", "under_review"].includes(a.status) ? <StatusBtn id={a.id} status="info_requested" label="University asked for more" /> : null}
              {["submitted", "under_review", "info_requested"].includes(a.status) ? <StatusBtn id={a.id} status="accepted" label="Offer received" primary /> : null}
              {["submitted", "under_review", "info_requested"].includes(a.status) ? <StatusBtn id={a.id} status="rejected" label="Rejected" /> : null}
              {!["withdrawn", "accepted", "rejected", "on_hold"].includes(a.status) ? <StatusBtn id={a.id} status="on_hold" label="On hold" /> : null}
              {!["withdrawn", "accepted", "rejected"].includes(a.status) ? <StatusBtn id={a.id} status="withdrawn" label="Withdrawn" /> : null}
              <ApplicationDialog leadId={leadId} app={a} courses={courses} intakes={intakes} campuses={campuses} trigger={<Button size="sm" variant="ghost">Edit</Button>} />
            </div>
          ) : null}
        </div>
      ))}
      {canEdit ? (
        <ApplicationDialog
          leadId={leadId}
          courses={courses}
          suggest={suggest}
          intakes={intakes}
          campuses={campuses}
          trigger={
            <Button size="sm" variant="outline" className="self-start">
              <FilePlus2 /> Start an application
            </Button>
          }
        />
      ) : null}
    </div>
  );
}

function StatusBtn({ id, status, label, primary }: { id: string; status: string; label: string; primary?: boolean }) {
  const [s, act, pending] = useActionState(applicationStatusAction, null);
  useToastState(s);
  return (
    <form action={act}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <Button size="sm" variant={primary ? "default" : "outline"} disabled={pending}>
        {label}
      </Button>
    </form>
  );
}

function ApplicationDialog({
  leadId,
  app,
  courses,
  intakes,
  campuses,
  trigger,
  suggest,
}: {
  /** What the student said they want, to fill a new application. */
  suggest?: { course: string | null; university: string | null; intake: string | null };
  leadId: string;
  app?: AppRow;
  courses: CourseOpt[];
  intakes: string[];
  campuses: string[];
  trigger: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const match = !app && suggest?.course ? courses.find((c) => c.name.toLowerCase() === suggest.course!.toLowerCase() && (!suggest.university || c.university.toLowerCase().includes(suggest.university.toLowerCase()))) : undefined;
  const [courseId, setCourseId] = useState(app?.courseId ?? match?.id ?? "");
  const [s, act, pending] = useActionState(async (p: Parameters<typeof saveApplicationAction>[0], fd: FormData) => {
    const r = await saveApplicationAction(p, fd);
    if (r?.ok) setOpen(false);
    return r;
  }, null);
  useToastState(s);
  const picked = courses.find((c) => c.id === courseId);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{app ? "Edit application" : "Start an application"}</DialogTitle>
          <DialogDescription>Pick the course from your catalogue, or type it if it isn&apos;t there yet.</DialogDescription>
        </DialogHeader>
        <ActionForm action={act} state={s} className="grid gap-4 sm:grid-cols-2">
          <input type="hidden" name="leadId" value={leadId} />
          {app ? <input type="hidden" name="id" value={app.id} /> : null}
          {courses.length ? (
            <Field label="Course from the catalogue" className="sm:col-span-2">
              <NativeSelect name="courseId" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                <option value="">Not in the catalogue</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}, {c.university}
                    {c.fee ? ` (${c.fee})` : ""}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          ) : null}
          {!picked ? (
            <>
              <Field label="Course">
                <Input name="course" defaultValue={app?.course ?? suggest?.course ?? ""} required maxLength={160} />
              </Field>
              <Field label="University">
                <Input name="university" defaultValue={app?.university ?? suggest?.university ?? ""} required maxLength={120} />
              </Field>
            </>
          ) : null}
          <Field label="Admission session">
            <Input name="intake" list="app-intakes" defaultValue={app?.intake ?? suggest?.intake ?? ""} />
            <datalist id="app-intakes">{intakes.map((i) => <option key={i} value={i} />)}</datalist>
          </Field>
          <Field label="Campus or mode" hint="optional">
            <Input name="campus" list="app-campuses" defaultValue={app?.campus ?? ""} />
            <datalist id="app-campuses">{campuses.map((i) => <option key={i} value={i} />)}</datalist>
          </Field>
          <Field label="University application no." hint="optional">
            <Input name="appNo" defaultValue={app?.appNo ?? ""} maxLength={80} />
          </Field>
          <Field label="Application deadline" hint="optional">
            <Input name="deadline" type="date" defaultValue={app?.deadline ?? ""} />
          </Field>
          <Field label="Application fee (₹)" hint="optional">
            <Input name="fee" inputMode="decimal" defaultValue={app?.feePaise ? String(app.feePaise / 100) : ""} maxLength={12} />
          </Field>
          <Field label="Next step" hint="optional">
            <Input name="nextAction" defaultValue={app?.nextAction ?? ""} maxLength={160} placeholder="e.g. Pay the application fee" />
          </Field>
          {app && ["accepted", "under_review", "submitted"].includes(app.status) ? (
            <>
              <Field label="Offer type" hint="when the university replies">
                <NativeSelect name="offerType" defaultValue={app.offerType ?? ""}>
                  <option value="">Not yet</option>
                  {OFFER_TYPES.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Reply to the offer by" hint="optional">
                <Input name="offerDeadline" type="date" defaultValue={app.offerDeadline ?? ""} />
              </Field>
              <Field label="Student's decision" hint="optional" className="sm:col-span-2">
                <NativeSelect name="studentDecision" defaultValue={app.studentDecision ?? ""}>
                  <option value="">Not shared yet</option>
                  {DECISIONS.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </NativeSelect>
              </Field>
            </>
          ) : null}
          <Field label="Notes" hint="optional" className="sm:col-span-2">
            <Textarea name="notes" defaultValue={app?.notes ?? ""} maxLength={2000} rows={2} />
          </Field>
          <Button type="submit" disabled={pending} className="self-start">
            {pending ? "Saving…" : app ? "Save" : "Start application"}
          </Button>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Documents ---------- */

function Documents({ leadId, docs, canEdit, storage }: Parameters<typeof AdmissionCard>[0]) {
  const [s1, makeList, p1] = useActionState(checklistAction, null);
  const [s2, add, p2] = useActionState(addDocumentAction, null);
  useToastState(s1);
  useToastState(s2);
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <div className="flex flex-col gap-3 pt-2">
      {docs.length === 0 ? <p className="text-sm text-muted-foreground">No checklist yet. Create it from the course&apos;s document list, or add documents one by one.</p> : null}
      {docs.length ? (
        <ul className="flex flex-col divide-y rounded-xl border">
          {docs.map((d) => (
            <DocItem key={d.id} d={d} canEdit={canEdit} storage={storage} />
          ))}
        </ul>
      ) : null}
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          <form action={makeList}>
            <input type="hidden" name="leadId" value={leadId} />
            <Button size="sm" variant="outline" disabled={p1}>
              <ListChecks /> Create checklist
            </Button>
          </form>
          <form
            ref={formRef}
            action={async (fd) => {
              await add(fd);
              formRef.current?.reset();
            }}
            className="flex gap-2"
          >
            <input type="hidden" name="leadId" value={leadId} />
            <Input name="name" placeholder="Another document" className="h-8 w-48" aria-label="Document name" maxLength={120} required />
            <Button size="sm" variant="ghost" disabled={p2}>
              <Plus /> Add
            </Button>
          </form>
        </div>
      ) : null}
      {!storage && canEdit ? <p className="text-xs text-muted-foreground">File uploads switch on once Vercel Blob is connected. Until then, tick documents as received and verified.</p> : null}
    </div>
  );
}

function DocItem({ d, canEdit, storage }: { d: DocRow; canEdit: boolean; storage: boolean }) {
  const [s, act, pending] = useActionState(documentStatusAction, null);
  useToastState(s);
  const router = useRouter();
  const [uploading, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const upload = (file: File) =>
    start(async () => {
      if (file.size > 4 * 1024 * 1024) {
        toast.error("Files can be up to 4 MB");
        return;
      }
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/documents/${d.id}`, { method: "POST", body: fd });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) toast.error(j.error ?? "Upload failed");
      else {
        toast.success(`${d.name} uploaded`);
        router.refresh();
      }
    });
  const set = (status: string, note?: string) => {
    const fd = new FormData();
    fd.append("id", d.id);
    fd.append("status", status);
    if (note) fd.append("note", note);
    startTransition(() => act(fd));
  };
  return (
    <li className="flex flex-wrap items-center gap-2 px-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{d.name}</span>
        {d.fileName || d.note ? <span className="block truncate text-xs text-muted-foreground">{[d.fileName, d.note].filter(Boolean).join(" · ")}</span> : null}
      </span>
      <Pill h={DOC_HUE[d.status]}>{DOC_LABEL[d.status]}</Pill>
      {d.versions?.length ? (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">{d.versions.length} older</summary>
          <ul className="mt-1 flex flex-col gap-0.5">
            {d.versions.map((v) => (
              <li key={v.id}>
                <a href={`/api/documents/${d.id}?v=${v.id}`} target="_blank" rel="noopener" className="underline">
                  {v.fileName ?? "file"}
                </a>{" "}
                <span className="text-muted-foreground">replaced {v.replacedAt.slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {d.fileName ? (
        <Button asChild size="icon" variant="ghost" aria-label={`Open ${d.name}`}>
          <a href={`/api/documents/${d.id}`} target="_blank" rel="noopener">
            <Download />
          </a>
        </Button>
      ) : null}
      {canEdit ? (
        <>
          {storage ? (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                className="sr-only"
                aria-label={`Upload ${d.name}`}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) upload(f);
                  e.target.value = "";
                }}
              />
              <Button size="icon" variant="ghost" aria-label={`Upload ${d.name}`} disabled={uploading} onClick={() => fileRef.current?.click()}>
                <Upload className={cn(uploading && "animate-pulse")} />
              </Button>
            </>
          ) : null}
          {d.status === "pending" ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => set("received")}>
              Received
            </Button>
          ) : null}
          {d.status !== "verified" ? (
            <Button size="icon" variant="ghost" aria-label={`Verify ${d.name}`} className="text-success" disabled={pending} onClick={() => set("verified")}>
              <Check />
            </Button>
          ) : null}
          {d.status !== "rejected" ? (
            <Button
              size="icon"
              variant="ghost"
              aria-label={`Reject ${d.name}`}
              className="text-destructive"
              disabled={pending}
              onClick={() => {
                const why = window.prompt(`Why is ${d.name} rejected? (the student will need a new one)`) ?? "";
                if (why.trim()) set("rejected", why.trim());
              }}
            >
              <X />
            </Button>
          ) : null}
        </>
      ) : null}
    </li>
  );
}

/* ---------- Appointments ---------- */

function Appointments({ leadId, appts, canEdit, people }: Parameters<typeof AdmissionCard>[0]) {
  const [open, setOpen] = useState(false);
  const [s, act, pending] = useActionState(async (p: Parameters<typeof bookAppointmentAction>[0], fd: FormData) => {
    const r = await bookAppointmentAction(p, fd);
    if (r?.ok) setOpen(false);
    return r;
  }, null);
  useToastState(s);
  return (
    <div className="flex flex-col gap-3 pt-2">
      {appts.length === 0 ? <p className="text-sm text-muted-foreground">Nothing booked. Booking a counselling session moves the student to Counselling Scheduled and reminds the counsellor 30 minutes before.</p> : null}
      {appts.map((a) => (
        <ApptItem key={a.id} a={a} canEdit={canEdit} />
      ))}
      {canEdit ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button size="sm" variant="outline" className="self-start">
              <CalendarPlus /> Book
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Book an appointment</DialogTitle>
              <DialogDescription>It shows on the Calendar and the person holding it gets a reminder.</DialogDescription>
            </DialogHeader>
            <ActionForm action={act} state={s} className="grid gap-4">
              <input type="hidden" name="leadId" value={leadId} />
              <Field label="What">
                <NativeSelect name="kind" defaultValue="counselling">
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k[0].toUpperCase() + k.slice(1)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
                <Field label="When">
                  <Input name="startsAt" type="datetime-local" required defaultValue={istAtLocal(1, 11)} />
                </Field>
                <Field label="Minutes">
                  <Input name="durationMin" type="number" min={10} max={480} defaultValue={30} />
                </Field>
              </div>
              {people.length ? (
                <Field label="Held by">
                  <NativeSelect name="ownerId" defaultValue="">
                    <option value="">The student&apos;s counsellor</option>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              ) : null}
              <Field label="Note" hint="optional">
                <Input name="note" maxLength={500} />
              </Field>
              <Button type="submit" disabled={pending} className="self-start">
                {pending ? "Booking…" : "Book"}
              </Button>
            </ActionForm>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

function ApptItem({ a, canEdit }: { a: ApptRow; canEdit: boolean }) {
  const [s, act, pending] = useActionState(appointmentStatusAction, null);
  useToastState(s);
  const go = (status: string) => {
    const fd = new FormData();
    fd.append("id", a.id);
    fd.append("status", status);
    startTransition(() => act(fd));
  };
  const hue = { scheduled: 235, done: 155, cancelled: 260, no_show: 20 }[a.status];
  const label = { scheduled: "Booked", done: "Done", cancelled: "Cancelled", no_show: "No show" }[a.status];
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium capitalize">
          {a.kind}, {when.format(new Date(a.startsAt))}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {a.durationMin} min with {a.owner}
          {a.note ? `, ${a.note}` : ""}
        </span>
      </span>
      <Pill h={hue}>{label}</Pill>
      {canEdit && a.status === "scheduled" ? (
        <>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => go("done")}>
            <FileCheck2 /> Done
          </Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => go("no_show")}>
            No show
          </Button>
          <Button size="sm" variant="ghost" disabled={pending} className="text-muted-foreground" onClick={() => go("cancelled")}>
            Cancel
          </Button>
        </>
      ) : null}
    </div>
  );
}

/* ---------- Admission confirmation ---------- */

function ConfirmAdmission({ leadId, apps, feeTotal }: Parameters<typeof AdmissionCard>[0]) {
  const [open, setOpen] = useState(false);
  const [s, act, pending] = useActionState(async (p: Parameters<typeof confirmAdmissionAction>[0], fd: FormData) => {
    const r = await confirmAdmissionAction(p, fd);
    if (r?.ok) setOpen(false);
    return r;
  }, null);
  useToastState(s);
  const usable = apps.filter((a) => !["rejected", "withdrawn"].includes(a.status));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" className="bg-gradient-to-r from-emerald-500 to-teal-500 text-white hover:from-emerald-600 hover:to-teal-600">
          <GraduationCap /> Confirm admission
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Confirm admission</DialogTitle>
          <DialogDescription>Marks the application accepted, moves the student to Admitted, tells finance, and books any partner commission.</DialogDescription>
        </DialogHeader>
        <ActionForm action={act} state={s} className="grid gap-4">
          <input type="hidden" name="leadId" value={leadId} />
          {usable.length ? (
            <Field label="Application">
              <NativeSelect name="applicationId" defaultValue={usable.find((a) => a.status === "accepted")?.id ?? usable[0].id}>
                {usable.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.course}, {a.university}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          ) : (
            <p className="rounded-lg bg-muted p-3 text-sm">No application yet: one is created from the student&apos;s course and university.</p>
          )}
          <Field label="University enrolment no." hint="optional">
            <Input name="enrollmentNo" maxLength={80} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Admitted on">
              <Input name="admittedOn" type="date" required defaultValue={istAtLocal(0, 12).slice(0, 10)} />
            </Field>
            <Field label="Course fee (₹)" hint="optional">
              <Input name="feeTotal" inputMode="decimal" defaultValue={feeTotal ? String(feeTotal / 100) : ""} />
            </Field>
          </div>
          <Button type="submit" disabled={pending} className="self-start">
            {pending ? "Confirming…" : "Confirm admission"}
          </Button>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}
