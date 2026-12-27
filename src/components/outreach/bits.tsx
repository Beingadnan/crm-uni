import Link from "next/link";
import { FlaskConical, Mail, MessageSquareText, PhoneCall } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { WhatsAppIcon } from "@/components/common/WhatsAppIcon";
import { CHANNELS, type ChannelKey } from "@/lib/outreachText";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/outreach", label: "Campaigns" },
  { href: "/outreach/templates", label: "Templates" },
  { href: "/outreach/opt-outs", label: "Opt-outs" },
] as const;

export function OutreachTabs({ active }: { active: (typeof TABS)[number]["href"] }) {
  return (
    <nav aria-label="Outreach" className="flex gap-1 overflow-x-auto rounded-xl border bg-card p-1">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.href === active ? "page" : undefined}
          className={cn(
            "rounded-lg px-3.5 py-1.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2",
            t.href === active && "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

const ICON: Record<ChannelKey, LucideIcon | typeof WhatsAppIcon> = { email: Mail, whatsapp: WhatsAppIcon, sms: MessageSquareText, voice: PhoneCall };
const HUE: Record<ChannelKey, string> = {
  email: "bg-info-soft text-info",
  whatsapp: "bg-success-soft text-success",
  sms: "bg-warning-soft text-warning",
  voice: "bg-brand-soft text-brand",
};

export function ChannelIcon({ channel, className }: { channel: ChannelKey; className?: string }) {
  const Icon = ICON[channel];
  return (
    <span className={cn("inline-grid size-8 shrink-0 place-items-center rounded-lg", HUE[channel], className)} aria-hidden>
      <Icon className="size-4" />
    </span>
  );
}

export function ChannelTag({ channel }: { channel: ChannelKey }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium", HUE[channel])}>
      {CHANNELS[channel].short}
    </span>
  );
}

const STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "bg-muted text-muted-foreground" },
  approved: { label: "Approved", cls: "bg-success-soft text-success" },
  archived: { label: "Archived", cls: "bg-muted text-muted-foreground" },
  scheduled: { label: "Scheduled", cls: "bg-info-soft text-info" },
  sending: { label: "Sending", cls: "bg-brand-soft text-brand" },
  paused: { label: "Paused", cls: "bg-warning-soft text-warning" },
  done: { label: "Finished", cls: "bg-success-soft text-success" },
  cancelled: { label: "Cancelled", cls: "bg-muted text-muted-foreground" },
};

export function StatusTag({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, cls: "bg-muted text-muted-foreground" };
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", s.cls)}>{s.label}</span>;
}

/** Shown wherever a send could be mistaken for a real one. */
export function TestModeNote({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-start gap-3 rounded-xl border border-warning/30 bg-warning-soft p-3 text-sm", className)} role="note">
      <FlaskConical className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <p>
        <b>Test mode.</b> No email, WhatsApp, SMS or call actually reaches students yet. Campaigns run end to end and are recorded here so you can
        check the audience and the message. Real sending starts once a channel&apos;s account is connected (email first).
      </p>
    </div>
  );
}
