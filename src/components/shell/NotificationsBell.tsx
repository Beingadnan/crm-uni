"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { markNotificationsRead, myNotifications } from "@/app/actions/shell";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { Notification } from "@/db/schema";
import { fmtAgo, noteHref } from "@/lib/format";

import { cn } from "@/lib/utils";

const POPPED = "crm.poppedLeads";
const FRESH_MS = 30 * 60_000;

/** New students given to me that haven't popped up yet in this browser. */
function freshAssignments(list: Notification[]) {
  let seen: string[] = [];
  try {
    seen = JSON.parse(localStorage.getItem(POPPED) ?? "[]");
  } catch {
    /* storage blocked */
  }
  const now = Date.now();
  return list.filter(
    (n) =>
      !n.readAt &&
      (n.type === "assigned" || n.type === "reassigned") &&
      now - new Date(n.createdAt).getTime() < FRESH_MS &&
      !seen.includes(n.id),
  );
}
function markPopped(ids: string[]) {
  try {
    const seen: string[] = JSON.parse(localStorage.getItem(POPPED) ?? "[]");
    localStorage.setItem(
      POPPED,
      JSON.stringify([...ids, ...seen].slice(0, 200)),
    );
  } catch {
    /* storage blocked */
  }
}

/** Bell with unread count. Checks every 30 seconds while the tab is open, and pops up new students. */
export function NotificationsBell({
  initialUnread,
}: {
  initialUnread: number;
}) {
  const [unread, setUnread] = useState(initialUnread);
  const [list, setList] = useState<Notification[]>([]);
  const [popup, setPopup] = useState<Notification[]>([]);
  const [, start] = useTransition();

  const load = () =>
    start(async () => {
      const r = await myNotifications();
      setList(r.list);
      setUnread(r.unread);
      const fresh = freshAssignments(r.list);
      if (fresh.length) {
        markPopped(fresh.map((n) => n.id));
        setPopup((p) => [
          ...fresh,
          ...p.filter((x) => !fresh.some((f) => f.id === x.id)),
        ]);
      }
    });

  useEffect(() => {
    load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 30_000);
    return () => clearInterval(t);
  }, []);

  const first = popup[0];
  const popupDialog = (
    <Dialog open={popup.length > 0} onOpenChange={(o) => !o && setPopup([])}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {popup.length > 1
              ? `${popup.length} new students for you`
              : "New student for you"}
          </DialogTitle>
          <DialogDescription>
            Call them now, while they still remember enquiring.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto">
          {popup.map((n) => (
            <li key={n.id} className="rounded-lg border p-3">
              <p className="text-sm font-medium">{n.title}</p>
              {n.body ? (
                <p className="text-xs text-muted-foreground">{n.body}</p>
              ) : null}
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setPopup([])}>
            Later
          </Button>
          {first?.leadId ? (
            <Button asChild onClick={() => setPopup([])}>
              <Link
                href={`/leads/${first.leadId}#log`}
                onClick={() => start(() => markNotificationsRead(first.id))}
              >
                Open {popup.length > 1 ? "the first" : "and call"}
              </Link>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return (
    <>
      {popupDialog}
      <Popover onOpenChange={(o) => o && load()}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="relative"
            aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
          >
            <Bell />
            {unread ? (
              <span className="absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white tabular">
                {unread > 99 ? "99+" : unread}
              </span>
            ) : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 p-0">
          <div className="flex items-center justify-between border-b px-3 py-2">
            <p className="text-sm font-semibold">Notifications</p>
            {unread ? (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0"
                onClick={() =>
                  start(async () => {
                    await markNotificationsRead();
                    load();
                  })
                }
              >
                Mark all read
              </Button>
            ) : null}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {list.length === 0 ? (
              <li className="p-6 text-center text-sm text-muted-foreground">
                Nothing yet.
              </li>
            ) : null}
            {list.map((n) => (
              <li
                key={n.id}
                className={cn(
                  "border-b last:border-0",
                  !n.readAt && "bg-accent/60",
                )}
              >
                <Link
                  href={noteHref(n)}
                  className="block px-3 py-2.5 hover:bg-accent"
                  onClick={() =>
                    !n.readAt && start(() => markNotificationsRead(n.id))
                  }
                >
                  <p className="text-sm font-medium">{n.title}</p>
                  {n.body ? (
                    <p className="text-xs text-muted-foreground">{n.body}</p>
                  ) : null}
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {fmtAgo(new Date(n.createdAt))}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
          <div className="border-t p-2 text-center">
            <Link
              href="/notifications"
              className="text-sm text-info hover:underline"
            >
              See all
            </Link>
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}
