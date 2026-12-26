import Link from "next/link";
import { CalendarRange } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RANGES } from "@/lib/server/analytics";
import { cn } from "@/lib/utils";

/** Period picker for reports: a segmented control plus a custom date range. Keeps other query params. */
export function RangeBar({ path, current, keep = {} }: { path: string; current: string; keep?: Record<string, string | undefined> }) {
  const q = (o: Record<string, string>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, ...o })) if (v) p.set(k, v);
    return `${path}?${p}`;
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <nav aria-label="Period" className="inline-flex rounded-lg border bg-card p-0.5 shadow-card">
        {Object.entries(RANGES).map(([k, label]) => (
          <Link
            key={k}
            href={q({ range: k })}
            aria-current={current === k ? "page" : undefined}
            className={cn(
              "rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors",
              current === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label.replace("Last ", "")}
          </Link>
        ))}
      </nav>
      <details className="relative" open={current === "custom" ? undefined : undefined}>
        <summary className={cn("inline-flex cursor-pointer items-center gap-1.5 rounded-lg border bg-card px-2.5 py-1.5 text-xs font-medium shadow-card", current === "custom" && "border-primary")}>
          <CalendarRange className="size-3.5" aria-hidden /> {current === "custom" ? "Custom range" : "Custom"}
        </summary>
        <form method="get" action={path} className="absolute right-0 z-20 mt-2 flex w-72 flex-col gap-2 rounded-xl border bg-popover p-3 shadow-pop">
          {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
          <label className="text-xs text-muted-foreground">
            From
            <Input type="date" name="from" required className="mt-1" />
          </label>
          <label className="text-xs text-muted-foreground">
            To
            <Input type="date" name="to" required className="mt-1" />
          </label>
          <Button size="sm">Apply</Button>
        </form>
      </details>
    </div>
  );
}
