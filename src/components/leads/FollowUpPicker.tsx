"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toLocalInput } from "@/lib/format";

export function istAtLocal(daysAhead: number, hour: number) {
  const ist = new Date(new Date().getTime() + 330 * 60_000);
  return toLocalInput(new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + daysAhead, hour, 0) - 330 * 60_000));
}

/** Quick picks for the next follow-up, in India time, plus a free date and time. */
export function FollowUpPicker({
  name = "followUpAt",
  required = false,
  value,
  onChange,
  id,
}: {
  name?: string;
  required?: boolean;
  value?: string;
  onChange?: (v: string) => void;
  id?: string;
}) {
  const [own, setOwn] = useState("");
  const [picked, setPicked] = useState("");
  const v = value ?? own;
  const set = (x: string) => (onChange ? onChange(x) : setOwn(x));
  const picks: [string, () => string][] = [
    ["In 2 hours", () => toLocalInput(new Date(new Date().getTime() + 2 * 3_600_000))],
    ["This evening", () => istAtLocal(0, 18)],
    ["Tomorrow 11 am", () => istAtLocal(1, 11)],
    ["In 3 days", () => istAtLocal(3, 11)],
    ["Next week", () => istAtLocal(7, 11)],
  ];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick picks">
        {picks.map(([label, fn]) => (
          <Button
            type="button"
            key={label}
            size="xs"
            variant={picked === label ? "default" : "outline"}
            aria-pressed={picked === label}
            onClick={() => {
              set(fn());
              setPicked(label);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      <Input
        id={id}
        type="datetime-local"
        name={name}
        value={v}
        required={required}
        onChange={(e) => {
          set(e.target.value);
          setPicked("");
        }}
        aria-label="Follow-up date and time"
      />
    </div>
  );
}
