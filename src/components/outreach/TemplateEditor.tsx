"use client";

import { useActionState, useRef, useState } from "react";
import { Archive, BadgeCheck, TriangleAlert } from "lucide-react";
import { approveTemplateAction, archiveTemplateAction, saveTemplateAction } from "@/app/actions/outreach";
import { ActionForm } from "@/components/common/ActionForm";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { CHANNELS, LIMITS, SAMPLE_VARS, unknownVars, VARIABLES, varsWithoutFallback, type ChannelKey } from "@/lib/outreachText";
import { cn } from "@/lib/utils";
import { ChannelIcon, StatusTag } from "./bits";
import { MessagePreview } from "./Preview";
import { ImagePicker } from "./ImagePicker";
import { channelTakesImage, imageSrc } from "@/lib/outreachImage";

export type TemplateValue = {
  id?: string;
  channel: ChannelKey;
  name: string;
  subject: string | null;
  body: string;
  providerRef: string | null;
  imagePath?: string | null;
  status: "draft" | "approved" | "archived";
  heroRef: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
};

const REF_LABEL: Partial<Record<ChannelKey, { label: string; hint: string }>> = {
  whatsapp: { label: "Meta template name", hint: "The name Meta approved it under, e.g. mba_followup_1. Needed before real sending." },
  sms: { label: "DLT template ID", hint: "From your DLT portal. Needed before real sending." },
};

export function TemplateEditor({ value, canApprove, canEdit }: { value: TemplateValue; canApprove: boolean; canEdit: boolean }) {
  const [channel, setChannel] = useState<ChannelKey>(value.channel);
  const [subject, setSubject] = useState(value.subject ?? "");
  const [body, setBody] = useState(value.body);
  const [image, setImage] = useState<string | null>(value.imagePath ?? null);
  const area = useRef<HTMLTextAreaElement>(null);
  const subj = useRef<HTMLInputElement>(null);
  const lastFocus = useRef<"body" | "subject">("body");
  const [s, act, pending] = useActionState(saveTemplateAction, null);
  useToastState(s);
  const isNew = !value.id;
  const takesImage = channelTakesImage(channel);
  const changed = subject !== (value.subject ?? "") || body !== value.body || image !== (value.imagePath ?? null);

  function insert(key: string) {
    const token = `{{${key}}}`;
    const el = lastFocus.current === "subject" && channel === "email" ? subj.current : area.current;
    const cur = el === subj.current ? subject : body;
    const set = el === subj.current ? setSubject : setBody;
    const start = el?.selectionStart ?? cur.length;
    const end = el?.selectionEnd ?? cur.length;
    set(cur.slice(0, start) + token + cur.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  const bad = unknownVars(`${subject} ${body}`);
  const gaps = varsWithoutFallback(`${subject} ${body}`);
  const ref = REF_LABEL[channel];
  const limit = LIMITS.body[channel];

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
      <ActionForm action={act} state={s} resetOnOk={false} className="flex min-w-0 flex-col gap-5 rounded-2xl border bg-card p-5">
        {value.id ? <input type="hidden" name="id" value={value.id} /> : null}
        <input type="hidden" name="channel" value={channel} />
        <input type="hidden" name="imagePath" value={takesImage ? (image ?? "") : ""} />

        {isNew ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">Channel</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(Object.keys(CHANNELS) as ChannelKey[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setChannel(c)}
                  aria-pressed={channel === c}
                  className={cn(
                    "flex items-center gap-2 rounded-xl border p-2.5 text-left text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-2",
                    channel === c && "border-primary bg-primary/5 ring-1 ring-primary",
                  )}
                >
                  <ChannelIcon channel={c} className="size-7" />
                  {CHANNELS[c].label}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{CHANNELS[channel].hint}</p>
          </fieldset>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <ChannelIcon channel={channel} />
            <span className="font-medium">{CHANNELS[channel].label} template</span>
            <StatusTag status={value.status} />
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="t-name">Name (only the team sees this)</Label>
          <Input id="t-name" name="name" defaultValue={value.name} maxLength={LIMITS.name} required placeholder="e.g. MBA follow-up after first call" disabled={!canEdit} />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium" id="vars-label">
            Add a student detail
          </span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="vars-label">
            {VARIABLES.map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => insert(v.key)}
                disabled={!canEdit}
                className="rounded-full border bg-background px-2.5 py-1 text-xs font-medium transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-2 disabled:opacity-50"
              >
                {v.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Write <code className="rounded bg-muted px-1">{"{{course|your course}}"}</code> to say &ldquo;your course&rdquo; when a student has none saved.
          </p>
        </div>

        {channel === "email" ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="t-subject">Subject line</Label>
            <Input
              id="t-subject"
              ref={subj}
              name="subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              onFocus={() => (lastFocus.current = "subject")}
              maxLength={LIMITS.subject}
              required
              placeholder="{{name}}, your Online MBA options"
              disabled={!canEdit}
            />
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="t-body">{channel === "voice" ? "Script" : "Message"}</Label>
          <Textarea
            id="t-body"
            ref={area}
            name="body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onFocus={() => (lastFocus.current = "body")}
            rows={channel === "email" ? 12 : 7}
            maxLength={limit}
            required
            disabled={!canEdit}
            placeholder={
              channel === "voice"
                ? "Hello {{name}}, this is Success Mentorix calling about {{course|the course}} you asked about…"
                : "Hi {{name}}, thanks for asking about {{course|online degrees}}…"
            }
          />
          <p className="text-right text-xs text-muted-foreground tabular">
            {body.length} / {limit.toLocaleString("en-IN")}
          </p>
        </div>

        {takesImage ? (
          <ImagePicker
            value={image}
            onChange={setImage}
            disabled={!canEdit}
            hint={
              channel === "whatsapp"
                ? "Sent above the message. Meta approves the picture together with the template."
                : "Shown above the message. Use a wide picture, about 1200 × 600, so it reads well on phones."
            }
          />
        ) : (
          <p className="text-xs text-muted-foreground">{CHANNELS[channel].label} can&apos;t carry pictures.</p>
        )}

        {ref ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="t-ref">{ref.label}</Label>
            <Input id="t-ref" name="providerRef" defaultValue={value.providerRef ?? ""} maxLength={120} disabled={!canEdit} />
            <p className="text-xs text-muted-foreground">{ref.hint}</p>
          </div>
        ) : null}

        {bad.length || gaps.length ? (
          <div className="flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-sm" role="status">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            <div className="space-y-1">
              {bad.length ? <p>The CRM doesn&apos;t know {bad.map((b) => `{{${b}}}`).join(", ")}. Use the buttons above.</p> : null}
              {gaps.length ? (
                <p>
                  Students without a saved {gaps.join(", ")} will see a gap. Add a fallback, e.g. <code>{`{{${gaps[0]}|…}}`}</code>.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        <p className="text-xs text-muted-foreground">
          Don&apos;t quote fees that aren&apos;t officially confirmed, and make no &ldquo;official&rdquo;, guaranteed, placement or limited-seat claims.
          Messages about a university need Hero Education&apos;s approval before they go out.
        </p>

        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : isNew ? "Save as draft" : "Save changes"}
            </Button>
            {value.status === "approved" && changed ? <span className="text-xs text-warning">Saving a changed message sends it back for approval.</span> : null}
          </div>
        ) : null}
      </ActionForm>

      <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-20 lg:self-start">
        <div>
          <p className="mb-2 text-sm font-medium">Preview</p>
          <p className="mb-3 text-xs text-muted-foreground">Shown with a sample student: Riya, Online MBA, Amity University Online.</p>
          <MessagePreview channel={channel} subject={subject} body={body} vars={SAMPLE_VARS} image={takesImage ? imageSrc(image) : null} />
        </div>
        {value.id ? <ApprovalCard value={value} canApprove={canApprove} canEdit={canEdit} dirty={changed} /> : null}
      </aside>
    </div>
  );
}

function ApprovalCard({ value, canApprove, canEdit, dirty }: { value: TemplateValue; canApprove: boolean; canEdit: boolean; dirty: boolean }) {
  const [a, actA, pA] = useActionState(approveTemplateAction, null);
  const [r, actR, pR] = useActionState(archiveTemplateAction, null);
  useToastState(a);
  useToastState(r);
  return (
    <div className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
      {value.status === "approved" ? (
        <div className="flex items-start gap-2 text-sm">
          <BadgeCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
          <div>
            <p className="font-medium">Approved{value.approvedBy ? ` by ${value.approvedBy}` : ""}</p>
            {value.approvedAt ? <p className="text-xs text-muted-foreground">{value.approvedAt}</p> : null}
            <p className="text-xs text-muted-foreground">Hero approval: {value.heroRef || "not noted"}</p>
          </div>
        </div>
      ) : value.status === "draft" ? (
        canApprove ? (
          <ActionForm action={actA} state={a} resetOnOk={false} className="flex flex-col gap-2">
            <input type="hidden" name="id" value={value.id} />
            <p className="text-sm font-medium">Approve for sending</p>
            <Label htmlFor="t-hero" className="text-xs font-normal text-muted-foreground">
              Hero Education approval reference (email date or ID). Needed for anything about a university.
            </Label>
            <Input id="t-hero" name="heroRef" maxLength={200} placeholder="e.g. Hero email, 22 Dec 2026" />
            <Button type="submit" variant="outline" disabled={pA || dirty}>
              {pA ? "Approving…" : "Approve"}
            </Button>
            {dirty ? <p className="text-xs text-muted-foreground">Save your changes first.</p> : null}
          </ActionForm>
        ) : (
          <p className="text-sm text-muted-foreground">Waiting for the owner or an admin to approve it. Only approved templates can be sent.</p>
        )
      ) : null}
      {canEdit && value.status !== "archived" ? (
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="ghost" size="sm" className="self-start text-muted-foreground">
              <Archive className="size-4" aria-hidden /> Archive
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Archive &ldquo;{value.name}&rdquo;?</DialogTitle>
              <DialogDescription>It disappears from the template list and can&apos;t be picked for new campaigns. Campaigns already sent keep their copy.</DialogDescription>
            </DialogHeader>
            <ActionForm action={actR} state={r}>
              <input type="hidden" name="id" value={value.id} />
              <DialogFooter>
                <Button type="submit" disabled={pR}>
                  Archive
                </Button>
              </DialogFooter>
            </ActionForm>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
