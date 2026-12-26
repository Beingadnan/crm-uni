import { ArrowDownRight, ArrowUpRight, Building2, FileUp, Footprints, Globe, Handshake, LayoutTemplate, Minus, MousePointerClick, PenLine, Phone, School, Search, Sparkles, Users } from "lucide-react";
import { WhatsAppIcon } from "@/components/common/WhatsAppIcon";
import type { LucideIcon } from "lucide-react";
import type { LeadSource } from "@/db/schema";
import { SOURCE_LABEL } from "@/lib/sources";
import { avatarHue, initials, stagePillStyle } from "@/lib/ui";
import { cn } from "@/lib/utils";

/** A coloured circle with initials. The colour comes from the name, so a person always looks the same. */
export function PersonAvatar({ name, size = 28, className, ring }: { name: string; size?: number; className?: string; ring?: boolean }) {
  const h = avatarHue(name);
  return (
    <span
      aria-hidden
      className={cn("inline-grid shrink-0 place-items-center rounded-full font-semibold select-none", ring && "ring-2 ring-card", className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.38)),
        background: `oklch(0.9 0.06 ${h})`,
        color: `oklch(0.38 0.12 ${h})`,
      }}
    >
      {initials(name)}
    </span>
  );
}

export function StagePill({ stageKey, label, tone, className }: { stageKey: string; label: string; tone?: string; className?: string }) {
  return (
    <span
      style={stagePillStyle(stageKey, tone)}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full bg-[var(--pill-bg)] px-2 py-0.5 text-xs font-medium whitespace-nowrap text-[var(--pill-fg)] dark:text-[var(--pill-fg-dark)]",
        className,
      )}
    >
      <span className="size-1.5 rounded-full bg-[var(--pill-dot)]" aria-hidden />
      {label}
    </span>
  );
}

const SOURCE_ICON: Record<LeadSource, [LucideIcon, string]> = {
  meta: [Sparkles, "oklch(0.55 0.2 262)"],
  google_ads: [Search, "oklch(0.6 0.18 30)"],
  google_lead_form: [LayoutTemplate, "oklch(0.6 0.18 30)"],
  website: [Globe, "oklch(0.55 0.05 258)"],
  landing_page: [MousePointerClick, "oklch(0.55 0.1 258)"],
  whatsapp: [WhatsAppIcon, "oklch(0.6 0.16 150)"],
  phone: [Phone, "oklch(0.55 0.12 200)"],
  walk_in: [Footprints, "oklch(0.55 0.12 50)"],
  portal: [School, "oklch(0.55 0.13 290)"],
  referral: [Users, "oklch(0.58 0.14 330)"],
  partner: [Handshake, "oklch(0.55 0.1 120)"],
  import: [FileUp, "oklch(0.55 0.03 258)"],
  manual: [PenLine, "oklch(0.55 0.03 258)"],
  other: [Building2, "oklch(0.55 0.03 258)"],
};

export function SourceChip({ source, detail, className }: { source: LeadSource; detail?: string | null; className?: string }) {
  const [Icon, color] = SOURCE_ICON[source];
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground", className)}>
      <span className="grid size-5 shrink-0 place-items-center rounded-md" style={{ background: `color-mix(in oklch, ${color} 14%, transparent)`, color }}>
        <Icon className="size-3" aria-hidden />
      </span>
      <span className="truncate">
        {SOURCE_LABEL[source]}
        {detail ? `: ${detail}` : ""}
      </span>
    </span>
  );
}

export function sourceColor(source: LeadSource) {
  return SOURCE_ICON[source][1];
}

/** Change against the previous period. `goodWhenUp` false for things like overdue counts. */
export function Delta({ now, before, goodWhenUp = true, suffix = "vs last period" }: { now: number; before: number; goodWhenUp?: boolean; suffix?: string }) {
  if (!before && !now) return <span className="text-xs text-muted-foreground">No data yet</span>;
  const pct = before ? Math.round(((now - before) / before) * 100) : 100;
  const flat = pct === 0;
  const up = pct > 0;
  const good = flat ? null : up === goodWhenUp;
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span
        className={cn(
          "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium tabular",
          good === null ? "bg-muted" : good ? "bg-success-soft text-success" : "bg-danger-soft text-destructive",
        )}
      >
        <Icon className="size-3" aria-hidden />
        {before ? `${Math.abs(pct)}%` : "new"}
      </span>
      {suffix}
    </span>
  );
}

/** Tiny inline trend line, server-rendered SVG. */
export function Sparkline({ data, color = "var(--chart-1)", width = 96, height = 32 }: { data: number[]; color?: string; width?: number; height?: number }) {
  if (data.length < 2) return null;
  const max = Math.max(...data, 1);
  const step = width / (data.length - 1);
  const pts = data.map((v, i) => [i * step, height - 3 - (v / max) * (height - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const id = `sg${Math.abs(data.reduce((a, b) => a * 31 + b, 7)) % 99991}`;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden className="overflow-visible">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.22" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${width} ${height} L0 ${height} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ProgressRing({ value, max, size = 76, label }: { value: number; max: number; size?: number; label?: string }) {
  const r = (size - 10) / 2;
  const c = 2 * Math.PI * r;
  const p = max ? Math.min(1, value / max) : 0;
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }} role="img" aria-label={label ?? `${value} of ${max}`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth="8" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--brand)" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${p * c} ${c}`} />
      </svg>
      <span className="absolute font-display text-lg font-bold tabular">{max ? `${Math.round(p * 100)}%` : "–"}</span>
    </div>
  );
}

/** A fixed set of friendly hues; the same label always gets the same colour. */
export const HUES = [282, 235, 160, 68, 340, 200, 25, 305] as const;
export function hueFor(key: string) {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

/** Headline number with trend and sparkline (HubSpot / Zoho pattern: every number has a comparison). Each card has its own hue. */
export function Kpi({
  label,
  value,
  delta,
  spark,
  icon: Icon,
  tone,
  href,
  hint,
  hue,
}: {
  label: string;
  value: React.ReactNode;
  delta?: React.ReactNode;
  spark?: number[];
  icon?: LucideIcon;
  tone?: "alert" | "brand";
  href?: string;
  hint?: React.ReactNode;
  hue?: number;
}) {
  const h = tone === "alert" ? 20 : tone === "brand" ? 68 : (hue ?? hueFor(label));
  const body = (
    <div
      style={{ "--h": h } as React.CSSProperties}
      className={cn(
        "hue-card relative flex h-full flex-col gap-3 overflow-hidden rounded-2xl border p-4 shadow-card transition-[transform,box-shadow]",
        href && "hover:-translate-y-0.5 hover:shadow-pop",
      )}
    >
      <div aria-hidden className="hue-tint pointer-events-none absolute -top-10 -right-10 size-28 rounded-full" />
      <div className="relative flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        {Icon ? (
          <span className="hue-chip grid size-8 place-items-center rounded-xl">
            <Icon className="size-4" aria-hidden />
          </span>
        ) : null}
      </div>
      <div className="relative flex items-end justify-between gap-3">
        <p className="hue-text font-display text-[1.85rem] leading-none font-bold tabular">{value}</p>
        {spark ? <Sparkline data={spark} color={`oklch(0.6 0.19 ${h})`} /> : null}
      </div>
      {delta || hint ? <div className="relative flex flex-wrap items-center gap-2 text-xs text-muted-foreground">{delta}{hint}</div> : null}
    </div>
  );
  return href ? (
    <a href={href} className="rounded-2xl focus-visible:outline-2">
      {body}
    </a>
  ) : (
    body
  );
}

/** Section heading inside a page, with an optional count and action. */
export function SectionTitle({ title, count, children }: { title: string; count?: number; children?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-base">
        {title}
        {count !== undefined ? <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground tabular">{count}</span> : null}
      </h2>
      {children}
    </div>
  );
}

const HEAT_STYLE = {
  hot: { h: 25, icon: "▲" },
  warm: { h: 68, icon: "●" },
  cold: { h: 235, icon: "▼" },
} as const;

/** Hot / Warm / Cold from the lead score; the title lists why. */
export function HeatBadge({ score, why, className }: { score: number; why?: string[]; className?: string }) {
  const heat = score >= 50 ? "hot" : score >= 25 ? "warm" : "cold";
  const label = heat === "hot" ? "Hot" : heat === "warm" ? "Warm" : "Cold";
  return (
    <span
      className={cn("hue-soft relative inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium tabular", className)}
      style={{ "--h": HEAT_STYLE[heat].h } as React.CSSProperties}
      title={why?.length ? `Score ${score}: ${why.join(", ")}` : `Score ${score}`}
    >
      <span aria-hidden className="text-[0.6rem]">
        {HEAT_STYLE[heat].icon}
      </span>
      {label}
      <span className="sr-only">, score {score}</span>
    </span>
  );
}

export function TagChip({ tag, className }: { tag: string; className?: string }) {
  return (
    <span className={cn("hue-soft inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", className)} style={{ "--h": hueFor(tag) } as React.CSSProperties}>
      {tag}
    </span>
  );
}
