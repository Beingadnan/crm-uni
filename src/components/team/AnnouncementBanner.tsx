import { Megaphone } from "lucide-react";
import type { announcements } from "@/db/schema";
import { cn } from "@/lib/utils";

/** Live announcements for this person, on their home page. */
export function AnnouncementBanner({ items }: { items: (typeof announcements.$inferSelect)[] }) {
  if (!items.length) return null;
  return (
    <section aria-label="Announcements" className="flex flex-col gap-2">
      {items.map((a) => (
        <div key={a.id} className={cn("flex gap-3 rounded-xl border p-3 text-sm", a.priority === "urgent" ? "border-destructive/40 bg-destructive/10" : a.priority === "important" ? "border-warning/40 bg-warning-soft" : "bg-card")}>
          <Megaphone className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0">
            <p className="font-medium">
              {a.priority === "urgent" ? "Urgent: " : a.priority === "important" ? "Important: " : ""}
              {a.title}
            </p>
            {a.body ? <p className="whitespace-pre-wrap text-muted-foreground">{a.body}</p> : null}
          </div>
        </div>
      ))}
    </section>
  );
}
