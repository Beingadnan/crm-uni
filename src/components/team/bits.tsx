import { AlertTriangle, CircleDot } from "lucide-react";
import type { DayStat, Flag, Presence } from "@/lib/monitor";
import { PRESENCE_LABEL, fmtMins } from "@/lib/monitor";
import { cn } from "@/lib/utils";

const PRESENCE_HUE: Record<Presence, number> = { active: 150, idle: 30, not_started: 15, signed_out: 0, break: 70, meeting: 200, off_shift: 250, on_leave: 280, inactive: 250 };

export function PresencePill({ state, mins, className }: { state: Presence; mins: number; className?: string }) {
  const text =
    state === "active"
      ? mins <= 1
        ? "Working now"
        : `Working, last ${mins} min ago`
      : state === "idle"
        ? `Idle ${fmtMins(mins)}`
        : state === "not_started"
          ? mins
            ? `Not started (${fmtMins(mins)} into shift)`
            : "Not started"
          : state === "signed_out"
            ? `Not signed in, no leads${mins ? ` (${fmtMins(mins)} into shift)` : ""}`
            : state === "break" || state === "meeting"
            ? `${PRESENCE_LABEL[state]}${mins ? `, ${fmtMins(mins)}` : ""}`
            : PRESENCE_LABEL[state];
  return (
    <span className={cn("hue-soft inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", className)} style={{ "--h": PRESENCE_HUE[state] } as React.CSSProperties}>
      <CircleDot className={cn("size-3", state === "active" && "animate-pulse motion-reduce:animate-none")} aria-hidden />
      {text}
    </span>
  );
}

export function FlagList({ flags }: { flags: Flag[] }) {
  if (!flags.length) return null;
  return (
    <ul className="flex flex-col gap-1">
      {flags.map((f) => (
        <li key={f.text} className={cn("flex items-start gap-1.5 text-xs", f.level === "red" ? "text-destructive" : "text-warning")}>
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {f.text}
        </li>
      ))}
    </ul>
  );
}

/** Calls per hour across the shift, as small bars. */
export function HourBars({ s, startHour, endHour, height = 32 }: { s: DayStat; startHour: number; endHour: number; height?: number }) {
  const hours = Array.from({ length: Math.max(1, endHour - startHour) }, (_, i) => startHour + i);
  const max = Math.max(4, ...hours.map((h) => s.hourly[h] ?? 0));
  const label = hours.map((h) => `${h % 12 || 12}${h < 12 ? "am" : "pm"}: ${s.hourly[h] ?? 0}`).join(", ");
  return (
    <div role="img" aria-label={`Calls per hour. ${label}`} className="flex items-end gap-0.5" style={{ height }}>
      {hours.map((h) => {
        const n = s.hourly[h] ?? 0;
        return (
          <span
            key={h}
            title={`${h % 12 || 12}${h < 12 ? " am" : " pm"}: ${n} call${n === 1 ? "" : "s"}`}
            className={cn("flex-1 rounded-sm", n ? "bg-brand" : "bg-muted")}
            style={{ height: n ? `${Math.max(12, (n / max) * 100)}%` : "12%" }}
          />
        );
      })}
    </div>
  );
}

export const talk = (sec: number) => (sec >= 3600 ? `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min` : `${Math.round(sec / 60)} min`);
