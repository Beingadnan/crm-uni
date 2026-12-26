import { ArrowRight, Phone } from "lucide-react";
import Link from "next/link";
import { HeatBadge, PersonAvatar, SourceChip, StagePill, TagChip } from "@/components/common/visual";
import { Button } from "@/components/ui/button";
import type { Lead, Status } from "@/db/schema";
import { fillTemplate, fmtAgo, fmtWhen } from "@/lib/format";
import { showsHeat } from "@/lib/score";
import { cn } from "@/lib/utils";
import { NoAnswerButton } from "./NoAnswerButton";
import { SnoozeMenu } from "./SnoozeMenu";
import { CallLink } from "./CallLink";
import { PhoneText } from "./PhoneText";
import { WhatsAppButton } from "./WhatsAppButton";

export function filledMessages(messages: { name: string; text: string }[], lead: Lead, counsellor: string) {
  return messages.map((m) => ({
    name: m.name,
    text: fillTemplate(m.text, { name: lead.name.split(" ")[0], counsellor: counsellor.split(" ")[0], course: lead.course }),
  }));
}

export function DueChip({ lead, stage, now }: { lead: Lead; stage?: Status; now: Date }) {
  const isNew = lead.attempts === 0 && !stage?.isContacted;
  if (isNew)
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-brand-soft px-1.5 py-0.5 text-xs font-medium text-foreground">
        <span className="size-1.5 animate-pulse rounded-full bg-brand motion-reduce:animate-none" aria-hidden /> New {fmtAgo(lead.createdAt, now)}
      </span>
    );
  if (!lead.nextFollowUpAt) return null;
  const overdue = lead.nextFollowUpAt.getTime() < now.getTime() - 15 * 60_000;
  return (
    <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap tabular", overdue ? "bg-danger-soft text-destructive" : "bg-muted text-muted-foreground")}>
      {overdue ? "Overdue " : ""}
      {fmtWhen(lead.nextFollowUpAt, now)}
    </span>
  );
}

/** One student in a work list: who, why now, the next step, and call / WhatsApp / log right there. */
export function LeadCard({
  lead,
  stage,
  now,
  messages,
  counsellor,
  ownerName,
  canEdit,
  showSource = false,
  snooze = false,
}: {
  lead: Lead;
  stage?: Status;
  now: Date;
  messages: { name: string; text: string }[];
  counsellor: string;
  ownerName?: string | null;
  canEdit: boolean;
  showSource?: boolean;
  snooze?: boolean;
}) {
  return (
    <div className="group grid gap-3 px-4 py-3 transition-colors hover:bg-accent/50 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
      <div className="flex min-w-0 items-start gap-3">
        <PersonAvatar name={lead.name} size={36} />
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/leads/${lead.id}`} className="font-medium hover:underline">
              {lead.name}
            </Link>
            {stage ? <StagePill stageKey={stage.key} label={stage.label} tone={stage.tone} /> : null}
            {lead.priority === "urgent" || lead.priority === "high" ? <span className={cn("rounded-md px-1.5 text-[11px] font-semibold", lead.priority === "urgent" ? "bg-destructive text-white" : "bg-brand-soft")}>{lead.priority === "urgent" ? "Urgent" : "High"}</span> : null}
            {lead.enquiryCount > 1 ? <span className="text-xs text-muted-foreground">Enquired {lead.enquiryCount}×</span> : null}
            {showsHeat(lead, stage) ? <HeatBadge score={lead.score} /> : null}
            {lead.tags.slice(0, 2).map((t) => (
              <TagChip key={t} tag={t} className="text-[11px]" />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {lead.course ? <span className="font-medium text-foreground/80">{lead.course}</span> : null}
            {lead.city ? <span>{lead.city}</span> : null}
            {showSource ? <SourceChip source={lead.source} /> : null}
            {ownerName !== undefined ? (
              <span className="inline-flex items-center gap-1">
                {ownerName ? <PersonAvatar name={ownerName} size={16} /> : null}
                {ownerName ?? "Unassigned"}
              </span>
            ) : null}
          </div>
          {stage?.nextAction && !stage.isClosed ? (
            <p className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <ArrowRight className="size-3 text-brand" aria-hidden /> {stage.nextAction}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-12 md:flex-nowrap md:pl-0">
        <span className="w-full md:w-auto">
          <DueChip lead={lead} stage={stage} now={now} />
        </span>
        {lead.phone ? (
          <Button asChild size="sm" className="h-8 bg-success text-white hover:bg-success/90">
            <CallLink phone={lead.phone} leadId={lead.id} name={lead.name} aria-label={`Call ${lead.name}`}>
              <Phone /> Call
            </CallLink>
          </Button>
        ) : null}
        {lead.phone ? <PhoneText phone={lead.phone} leadId={lead.id} name={lead.name} className="text-sm text-muted-foreground" /> : null}
        {canEdit ? <WhatsAppButton leadId={lead.id} phone={lead.whatsapp ?? lead.phone} messages={filledMessages(messages, lead, counsellor)} size="sm" compact /> : null}
        {canEdit ? (
          <Button asChild size="sm" variant="outline" className="h-8">
            <Link href={`/leads/${lead.id}#log`}>Log</Link>
          </Button>
        ) : null}
        {canEdit && lead.phone && stage && !stage.isClosed ? <NoAnswerButton leadId={lead.id} name={lead.name} /> : null}
        {canEdit && snooze ? <SnoozeMenu leadId={lead.id} name={lead.name} /> : null}
      </div>
    </div>
  );
}

/** The single student to call right now, set large (Close's power-dialer pattern). */
export function NextUpCard({
  lead,
  stage,
  now,
  messages,
  counsellor,
  reason,
  canEdit,
  showSource = false,
  lastCall,
  skipHref,
}: {
  lead: Lead;
  stage?: Status;
  now: Date;
  messages: { name: string; text: string }[];
  counsellor: string;
  reason: string;
  lastCall?: string | null;
  skipHref?: string;
  canEdit: boolean;
  showSource?: boolean;
}) {
  return (
    <section aria-label="Call next" className="relative overflow-hidden rounded-2xl border bg-card p-5 shadow-card">
      <div className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-brand" aria-hidden />
      <p className="mb-3 text-xs font-medium text-muted-foreground">Call next: {reason}</p>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <PersonAvatar name={lead.name} size={56} />
          <div className="min-w-0">
            <Link href={`/leads/${lead.id}`} className="font-display text-xl font-bold hover:underline">
              {lead.name}
            </Link>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {stage ? <StagePill stageKey={stage.key} label={stage.label} tone={stage.tone} /> : null}
              {lead.course ? <span className="text-foreground/80">{lead.course}</span> : null}
              {lead.city ? <span>{lead.city}</span> : null}
              {showSource ? <SourceChip source={lead.source} /> : null}
            </div>
            {stage?.nextAction ? (
              <p className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium">
                <ArrowRight className="size-4 text-brand" aria-hidden /> {stage.nextAction}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {lead.phone ? (
            <Button asChild size="lg" className="bg-success text-white hover:bg-success/90">
              <CallLink phone={lead.phone} leadId={lead.id} name={lead.name}>
                <Phone /> Call
              </CallLink>
            </Button>
          ) : null}
          {lead.phone ? <PhoneText phone={lead.phone} leadId={lead.id} name={lead.name} className="text-base font-semibold" /> : null}
          {canEdit ? <WhatsAppButton leadId={lead.id} phone={lead.whatsapp ?? lead.phone} messages={filledMessages(messages, lead, counsellor)} /> : null}
          {canEdit ? (
            <Button asChild variant="outline">
              <Link href={`/leads/${lead.id}#log`}>Log the call</Link>
            </Button>
          ) : null}
          {canEdit && lead.phone ? <NoAnswerButton leadId={lead.id} name={lead.name} /> : null}
          {skipHref ? (
            <Button asChild variant="ghost" size="sm">
              <Link href={skipHref}>Skip for now</Link>
            </Button>
          ) : null}
        </div>
      </div>
      {lastCall ? <p className="mt-3 rounded-lg bg-muted px-3 py-2 text-sm">Last time: {lastCall}</p> : null}
      <p className="mt-3 text-xs text-muted-foreground">
        {lead.attempts ? `${lead.attempts} call${lead.attempts === 1 ? "" : "s"} so far. ` : "Not called yet. "}
        Enquired {fmtAgo(lead.createdAt, now)}
        {lead.enquiryCount > 1 ? `, ${lead.enquiryCount} times` : ""}.
      </p>
    </section>
  );
}
