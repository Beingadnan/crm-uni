"use client";

import Link from "next/link";
import { useTransition } from "react";
import { toast } from "sonner";
import { announcementOpAction } from "@/app/actions/team";
import { Button } from "@/components/ui/button";

/** Remind the people who haven't read it, turn it into a task, or archive it. */
export function AnnouncementOps({ id, canRemind, title }: { id: string; canRemind: boolean; title: string }) {
  const [pending, start] = useTransition();
  const run = (op: "archive" | "remind") =>
    start(async () => {
      const r = await announcementOpAction(id, op);
      if (r?.error) toast.error(r.error);
      else if (r?.ok) toast.success(r.ok);
    });
  return (
    <>
      {canRemind ? (
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => run("remind")}>
          Remind unread
        </Button>
      ) : null}
      <Button asChild size="sm" variant="ghost">
        <Link href={`/tasks?new=${encodeURIComponent(title.slice(0, 120))}`}>Make a task</Link>
      </Button>
      <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={pending} onClick={() => run("archive")}>
        Archive
      </Button>
    </>
  );
}
