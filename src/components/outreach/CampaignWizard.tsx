"use client";

import Link from "next/link";
import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronRight, Loader2, Users, X } from "lucide-react";
import { createCampaignAction, previewAudienceAction, type AudiencePreview } from "@/app/actions/outreach";
import { ActionForm } from "@/components/common/ActionForm";
import { NativeSelect } from "@/components/common/NativeSelect";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BIG_SEND, CHANNELS, SAMPLE_VARS, type ChannelKey } from "@/lib/outreachText";
import { cn } from "@/lib/utils";
import { ChannelIcon, TestModeNote } from "./bits";
import { MessagePreview } from "./Preview";
import { imageSrc } from "@/lib/outreachImage";

export type WizardTemplate = { id: string; channel: ChannelKey; name: string; subject: string | null; body: string; imagePath: string | null };
type Opt = { value: string; label: string };
type Filters = { view: string; stage: string; source: string; owner: string; course: string; from: string; to: string };

const STEPS = ["Channel", "Message", "Who gets it", "Check and send"] as const;
export const PICK_KEY = "outreach.pickedLeads";

export function CampaignWizard({
  templates,
  views,
  stages,
  sources,
  owners,
  minSchedule,
  canApprove,
  fromLeads = false,
}: {
  fromLeads?: boolean;
  templates: WizardTemplate[];
  views: Opt[];
  stages: Opt[];
  sources: Opt[] | null;
  owners: Opt[];
  minSchedule: string;
  canApprove: boolean;
}) {
  const [step, setStep] = useState(0);
  const [channel, setChannel] = useState<ChannelKey | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [f, setF] = useState<Filters>({ view: "everything", stage: "", source: "", owner: "", course: "", from: "", to: "" });
  const [picked, setPicked] = useState<string[] | null>(() => (fromLeads ? readPicked() : null));
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [counting, startCount] = useTransition();
  const [when, setWhen] = useState<"now" | "later">("now");
  const [name, setName] = useState("");
  const [s, act, pending] = useActionState(createCampaignAction, null);
  useToastState(s);

  // Students picked on All Leads arrive through session storage (too many for a link).
  useEffect(() => {
    try {
      if (!fromLeads) sessionStorage.removeItem(PICK_KEY);
    } catch {}
  }, [fromLeads]);

  // Once sent, the picked list has done its job.
  useEffect(() => {
    if (!pending) return;
    try {
      sessionStorage.removeItem(PICK_KEY);
    } catch {}
  }, [pending]);

  const byChannel = useMemo(() => {
    const m: Record<ChannelKey, WizardTemplate[]> = { email: [], whatsapp: [], sms: [], voice: [] };
    for (const t of templates) m[t.channel].push(t);
    return m;
  }, [templates]);
  const template = templates.find((t) => t.id === templateId) ?? null;

  const filtersJson = useMemo(() => {
    const out: Record<string, unknown> = picked ? { leadIds: picked } : {};
    if (!picked) for (const [k, v] of Object.entries(f)) if (v) out[k] = v;
    return JSON.stringify(out);
  }, [f, picked]);

  // Live count, a moment after the filters stop changing.
  useEffect(() => {
    if (!channel || step < 2) return;
    const t = setTimeout(() => startCount(async () => setPreview(await previewAudienceAction(channel, filtersJson))), 300);
    return () => clearTimeout(t);
  }, [channel, filtersJson, step]);

  const set = (k: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  const canNext = step === 0 ? !!channel : step === 1 ? !!template : step === 2 ? !!preview && preview.send > 0 && !counting : true;
  const big = (preview?.send ?? 0) > BIG_SEND;

  return (
    <div className="flex flex-col gap-5">
      <ol className="flex flex-wrap items-center gap-1 rounded-2xl border bg-card p-2" aria-label="Steps">
        {STEPS.map((label, i) => (
          <li key={label} className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => i < step && setStep(i)}
              disabled={i > step}
              aria-current={i === step ? "step" : undefined}
              className={cn(
                "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition-colors focus-visible:outline-2",
                i === step ? "bg-primary/10 font-semibold text-foreground" : i < step ? "text-foreground hover:bg-accent" : "text-muted-foreground",
              )}
            >
              <span
                className={cn(
                  "grid size-6 place-items-center rounded-full border text-xs font-semibold tabular",
                  i < step && "border-primary bg-primary text-primary-foreground",
                  i === step && "border-primary text-primary",
                )}
              >
                {i < step ? <Check className="size-3.5" aria-hidden /> : i + 1}
              </span>
              {label}
            </button>
            {i < STEPS.length - 1 ? <ChevronRight className="size-4 text-muted-foreground/60" aria-hidden /> : null}
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <section className="grid gap-3 sm:grid-cols-2" aria-label="Pick a channel">
          {(Object.keys(CHANNELS) as ChannelKey[]).map((c) => {
            const n = byChannel[c].length;
            return (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setChannel(c);
                  if (template?.channel !== c) setTemplateId("");
                }}
                aria-pressed={channel === c}
                className={cn(
                  "flex items-start gap-3 rounded-2xl border bg-card p-4 text-left transition-colors hover:bg-accent/50 focus-visible:outline-2",
                  channel === c && "border-primary ring-1 ring-primary",
                )}
              >
                <ChannelIcon channel={c} className="size-10" />
                <span className="min-w-0">
                  <span className="block font-semibold">{CHANNELS[c].label}</span>
                  <span className="block text-sm text-muted-foreground">{CHANNELS[c].hint}</span>
                  <span className={cn("mt-2 block text-xs font-medium", n ? "text-success" : "text-muted-foreground")}>
                    {n ? `${n} approved ${n === 1 ? "template" : "templates"}` : "No approved template yet"}
                  </span>
                </span>
              </button>
            );
          })}
        </section>
      ) : null}

      {step === 1 && channel ? (
        <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]" aria-label="Pick a message">
          <div className="flex flex-col gap-2">
            {byChannel[channel].length ? (
              byChannel[channel].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTemplateId(t.id)}
                  aria-pressed={templateId === t.id}
                  className={cn(
                    "rounded-xl border bg-card p-3.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-2",
                    templateId === t.id && "border-primary ring-1 ring-primary",
                  )}
                >
                  <span className="block font-medium">
                    {t.name}
                    {t.imagePath ? <span className="ml-2 text-xs font-normal text-muted-foreground">with picture</span> : null}
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-sm text-muted-foreground">{t.subject ? `${t.subject}: ` : ""}{t.body}</span>
                </button>
              ))
            ) : (
              <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                No approved {CHANNELS[channel].label} template yet.{" "}
                <Link href="/outreach/templates/new" className="font-medium text-primary underline-offset-2 hover:underline">
                  Write one
                </Link>
                {canApprove ? " and approve it." : " and ask the owner to approve it."}
              </div>
            )}
          </div>
          <div>
            {template ? (
              <MessagePreview channel={template.channel} subject={template.subject} body={template.body} vars={SAMPLE_VARS} image={imageSrc(template.imagePath)} />
            ) : (
              <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Pick a message to see it as a student would.</p>
            )}
          </div>
        </section>
      ) : null}

      {step === 2 && channel ? (
        <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)]" aria-label="Who gets it">
          <div className="flex flex-col gap-4 rounded-2xl border bg-card p-5">
            {picked ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-primary/5 p-3 text-sm">
                <span>
                  <b>{picked.length}</b> students picked on All Leads.
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setPicked(null);
                    try {
                      sessionStorage.removeItem(PICK_KEY);
                    } catch {}
                  }}
                >
                  <X className="size-4" aria-hidden /> Use filters instead
                </Button>
              </div>
            ) : (
              <>
                <fieldset>
                  <legend className="mb-2 text-sm font-medium">Students</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {views.map((v) => (
                      <button
                        key={v.value}
                        type="button"
                        onClick={() => setF((p) => ({ ...p, view: v.value }))}
                        aria-pressed={f.view === v.value}
                        className={cn(
                          "rounded-full border px-3 py-1 text-sm transition-colors hover:bg-accent focus-visible:outline-2",
                          f.view === v.value && "border-primary bg-primary text-primary-foreground hover:bg-primary",
                        )}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Stage">
                    <NativeSelect value={f.stage} onChange={set("stage")}>
                      <option value="">Any stage</option>
                      {stages.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Field label="Counsellor">
                    <NativeSelect value={f.owner} onChange={set("owner")}>
                      <option value="">Anyone</option>
                      <option value="none">Not given to anyone</option>
                      {owners.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  {sources ? (
                    <Field label="Source">
                      <NativeSelect value={f.source} onChange={set("source")}>
                        <option value="">Any source</option>
                        {sources.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </NativeSelect>
                    </Field>
                  ) : null}
                  <Field label="Course contains">
                    <Input value={f.course} onChange={set("course")} placeholder="e.g. MBA" maxLength={120} />
                  </Field>
                  <Field label="Enquired from">
                    <Input type="date" value={f.from} onChange={set("from")} />
                  </Field>
                  <Field label="Enquired until">
                    <Input type="date" value={f.to} onChange={set("to")} />
                  </Field>
                </div>
              </>
            )}
          </div>
          <AudienceCard preview={preview} counting={counting} channel={channel} />
        </section>
      ) : null}

      {step === 3 && channel && template && preview ? (
        <ActionForm action={act} state={s} resetOnOk={false} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
          <input type="hidden" name="templateId" value={template.id} />
          <input type="hidden" name="filters" value={filtersJson} />
          <div className="flex flex-col gap-4 rounded-2xl border bg-card p-5">
            <TestModeNote />
            <Field label="Campaign name (only the team sees this)" htmlFor="c-name">
              <Input id="c-name" name="name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder={`e.g. ${template.name}, December`} />
            </Field>
            <dl className="grid gap-x-4 gap-y-2 rounded-xl bg-muted/50 p-4 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">Channel</dt>
              <dd className="font-medium">{CHANNELS[channel].label}</dd>
              <dt className="text-muted-foreground">Message</dt>
              <dd className="font-medium">{template.name}</dd>
              <dt className="text-muted-foreground">Goes to</dt>
              <dd className="font-medium tabular">
                {preview.send.toLocaleString("en-IN")} {preview.send === 1 ? "student" : "students"}
                {preview.skip.length ? <span className="font-normal text-muted-foreground"> ({preview.skip.reduce((n, x) => n + x.n, 0)} left out)</span> : null}
              </dd>
              <dt className="text-muted-foreground">Cost</dt>
              <dd>{CHANNELS[channel].cost}</dd>
            </dl>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">When</legend>
              <label className="flex items-center gap-2 text-sm">
                <input type="radio" name="when" value="now" checked={when === "now"} onChange={() => setWhen("now")} className="accent-primary" /> Send now
                {CHANNELS[channel].quietHours ? <span className="text-xs text-muted-foreground">(after 9 pm it waits until 9 am)</span> : null}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="radio" name="when" value="later" checked={when === "later"} onChange={() => setWhen("later")} className="accent-primary" /> Schedule
              </label>
              {when === "later" ? <Input type="datetime-local" name="scheduledAt" min={minSchedule} required className="max-w-60" aria-label="Send at (India time)" /> : null}
            </fieldset>
            {big ? (
              <Field label={`You're sending to ${preview.send.toLocaleString("en-IN")} students. Type ${preview.send} to confirm.`} htmlFor="c-confirm">
                <Input id="c-confirm" name="confirmCount" inputMode="numeric" autoComplete="off" required className="max-w-40" />
              </Field>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={pending || !name.trim()}>
                {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                {when === "later" ? "Schedule campaign" : `Send to ${preview.send.toLocaleString("en-IN")} ${preview.send === 1 ? "student" : "students"}`}
              </Button>
            </div>
          </div>
          <MessagePreview channel={template.channel} subject={template.subject} body={template.body} vars={SAMPLE_VARS} image={imageSrc(template.imagePath)} />
        </ActionForm>
      ) : null}

      {step < 3 ? (
        <div className="flex items-center justify-between gap-3">
          <Button type="button" variant="ghost" onClick={() => setStep((n) => Math.max(0, n - 1))} disabled={step === 0}>
            <ArrowLeft className="size-4" aria-hidden /> Back
          </Button>
          <Button type="button" onClick={() => setStep((n) => n + 1)} disabled={!canNext}>
            Continue <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      ) : (
        <Button type="button" variant="ghost" className="self-start" onClick={() => setStep(2)}>
          <ArrowLeft className="size-4" aria-hidden /> Back
        </Button>
      )}
    </div>
  );
}

function readPicked(): string[] | null {
  if (typeof window === "undefined") return null;
  try {
    const ids = JSON.parse(sessionStorage.getItem(PICK_KEY) ?? "null");
    return Array.isArray(ids) && ids.length ? ids.filter((x): x is string => typeof x === "string").slice(0, 2000) : null;
  } catch {
    return null; // storage blocked: start with filters
  }
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor} className="text-sm">
        {label}
      </Label>
      {children}
    </div>
  );
}

function AudienceCard({ preview, counting, channel }: { preview: AudiencePreview | null; counting: boolean; channel: ChannelKey }) {
  return (
    <aside className="flex flex-col gap-3 rounded-2xl border bg-card p-5 lg:sticky lg:top-20 lg:self-start" aria-live="polite">
      <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
        <Users className="size-4" aria-hidden /> Will receive it
        {counting ? <Loader2 className="size-3.5 animate-spin" aria-label="Counting" /> : null}
      </div>
      {preview?.error ? (
        <p className="text-sm text-destructive">{preview.error}</p>
      ) : (
        <>
          <p className={cn("font-display text-4xl font-bold tabular transition-opacity", counting && "opacity-50")}>{(preview?.send ?? 0).toLocaleString("en-IN")}</p>
          <p className="text-sm text-muted-foreground">
            of {(preview?.matched ?? 0).toLocaleString("en-IN")} matching students on {CHANNELS[channel].label}
          </p>
          {preview?.skip.length ? (
            <ul className="space-y-1 border-t pt-3 text-sm">
              {preview.skip.map((x) => (
                <li key={x.reason} className="flex justify-between gap-2">
                  <span className="text-muted-foreground">{x.reason}</span>
                  <span className="tabular">{x.n}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {preview?.sample.length ? (
            <p className="border-t pt-3 text-xs text-muted-foreground">
              Including {preview.sample.join(", ")}
              {preview.send > preview.sample.length ? " and more" : ""}
            </p>
          ) : null}
        </>
      )}
    </aside>
  );
}
