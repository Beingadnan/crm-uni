import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import type { Status } from "@/db/schema";
import { cn } from "@/lib/utils";

/** Every page opens on a colourful band: title, one line, and the page's main actions. */
export function PageHeader({
  title,
  description,
  children,
  eyebrow,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  eyebrow?: React.ReactNode;
}) {
  return (
    <div className="hero-band relative overflow-hidden rounded-2xl px-5 py-5 text-white shadow-pop sm:px-7 sm:py-6">
      <div aria-hidden className="pointer-events-none absolute -top-16 right-10 size-44 rounded-full bg-white/10 blur-2xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-20 left-1/3 size-52 rounded-full bg-amber-300/20 blur-3xl" />
      <div className="relative flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {eyebrow ? <p className="mb-1 text-sm text-white/75">{eyebrow}</p> : null}
          <h1 className="text-2xl text-white sm:text-[1.75rem]">{title}</h1>
          {description ? <p className="mt-1 max-w-2xl text-sm text-white/80">{description}</p> : null}
        </div>
        {children ? <div className="hero-actions flex flex-wrap items-center gap-2">{children}</div> : null}
      </div>
    </div>
  );
}

const TONE: Record<string, string> = {
  info: "bg-info/12 text-info border-info/20",
  warn: "bg-warning/15 text-warning border-warning/25",
  good: "bg-success/12 text-success border-success/20",
  best: "bg-success text-white border-transparent",
  bad: "bg-destructive/12 text-destructive border-destructive/20",
  neutral: "bg-muted text-muted-foreground",
};

export function StageBadge({ status, className }: { status?: Pick<Status, "label" | "tone"> | null; className?: string }) {
  if (!status) return null;
  return (
    <Badge variant="outline" className={cn("font-medium", TONE[status.tone] ?? TONE.neutral, className)}>
      {status.label}
    </Badge>
  );
}

export function PriorityBadge({ priority }: { priority: "urgent" | "high" | "medium" | "low" }) {
  if (priority === "medium") return null;
  return (
    <Badge variant="outline" className={priority === "urgent" ? "border-destructive/50 bg-destructive/15 text-foreground" : priority === "high" ? "border-brand/40 bg-brand/20 text-foreground" : "text-muted-foreground"}>
      {priority === "urgent" ? "Urgent" : priority === "high" ? "High priority" : "Low priority"}
    </Badge>
  );
}

export function StatCard({
  label,
  value,
  hint,
  href,
  alert,
  icon: Icon,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  href?: string;
  alert?: boolean;
  icon?: LucideIcon;
}) {
  const body = (
    <Card className={cn("h-full gap-0 py-4 transition-colors", alert && "border-destructive/40 bg-destructive/5", href && "hover:bg-accent/60")}>
      <CardContent className="flex items-start justify-between gap-2 px-4">
        <div className="min-w-0">
          <p className="font-display text-2xl font-bold tabular">{value}</p>
          <p className="text-sm text-muted-foreground">{label}</p>
          {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        {Icon ? <Icon className={cn("size-5 shrink-0", alert ? "text-destructive" : "text-muted-foreground")} aria-hidden /> : null}
      </CardContent>
    </Card>
  );
  return href ? (
    <Link href={href} className="rounded-xl focus-visible:outline-2">
      {body}
    </Link>
  ) : (
    body
  );
}

export function EmptyState({ title, children, icon: Icon }: { title: string; children?: React.ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
      {Icon ? <Icon className="size-8 text-muted-foreground" aria-hidden /> : null}
      <p className="font-medium">{title}</p>
      {children ? <div className="max-w-md text-sm text-muted-foreground">{children}</div> : null}
    </div>
  );
}
