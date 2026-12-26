"use client";

import { useState, useTransition } from "react";
import { Check, Tags } from "lucide-react";
import { toast } from "sonner";
import { setTagsAction } from "@/app/actions/leads";
import { TagChip } from "@/components/common/visual";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/** Tags on a student, picked from the admin's list. */
export function TagsEditor({ leadId, tags, options, canEdit }: { leadId: string; tags: string[]; options: string[]; canEdit: boolean }) {
  const [picked, setPicked] = useState(tags);
  const [pending, start] = useTransition();
  const toggle = (t: string) => {
    const next = picked.includes(t) ? picked.filter((x) => x !== t) : [...picked, t];
    const before = picked;
    setPicked(next);
    start(async () => {
      const r = await setTagsAction(leadId, next);
      if (r?.error) {
        setPicked(before);
        toast.error(r.error);
      }
    });
  };
  if (!canEdit && !picked.length) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      {picked.map((t) => (
        <TagChip key={t} tag={t} />
      ))}
      {canEdit && options.length ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="h-6 gap-1 px-2 text-xs text-muted-foreground" disabled={pending}>
              <Tags className="size-3.5" /> {picked.length ? "Edit tags" : "Add tag"}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-60 p-1">
            <ul className="max-h-72 overflow-y-auto" aria-label="Tags">
              {options.map((t) => {
                const on = picked.includes(t);
                return (
                  <li key={t}>
                    <button
                      type="button"
                      onClick={() => toggle(t)}
                      aria-pressed={on}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                    >
                      <Check className={cn("size-4", on ? "opacity-100" : "opacity-0")} aria-hidden />
                      {t}
                    </button>
                  </li>
                );
              })}
            </ul>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}
