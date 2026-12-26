"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { searchLeads, type SearchHit } from "@/app/actions/shell";
import { Button } from "@/components/ui/button";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";

/** Find any student by name, mobile, email, course, city or #number. Ctrl/⌘ K or "/" opens it. */
export function SearchCommand() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [pending, start] = useTransition();
  const router = useRouter();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /input|textarea|select/i.test(e.target.tagName);
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(() => start(async () => setHits(await searchLeads(q))), 200);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <>
      <Button variant="outline" className="h-9 w-full max-w-sm justify-start gap-2 text-muted-foreground" onClick={() => setOpen(true)}>
        <Search className="size-4" />
        <span className="flex-1 text-left">Search students…</span>
        <kbd className="hidden rounded border bg-muted px-1.5 text-xs sm:inline">Ctrl K</kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Search students" description="Name, mobile, email, course, city or lead number">
        <CommandInput placeholder="Name, mobile, email, course or #number" value={q} onValueChange={setQ} />
        <CommandList>
          <CommandEmpty>{q.trim().length < 2 ? "Type at least 2 letters." : pending ? "Searching…" : "No students found."}</CommandEmpty>
          {q.trim().length >= 2 && hits.length ? (
            <CommandGroup heading="Students">
              {hits.map((h) => (
                <CommandItem
                  key={h.id}
                  value={`${h.name} ${h.phone ?? ""} ${h.ref}`}
                  onSelect={() => {
                    setOpen(false);
                    router.push(`/leads/${h.id}`);
                  }}
                >
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="font-medium">{h.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      #{h.ref}
                      {h.phone ? `, +91 ${h.phone}` : ""}
                      {h.course ? `, ${h.course}` : ""}
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground">{h.stage}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
        </CommandList>
      </CommandDialog>
    </>
  );
}
