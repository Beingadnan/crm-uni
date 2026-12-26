import { noteHref } from "@/lib/format";
import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { Bell, Settings2 } from "lucide-react";
import { markNotificationsRead } from "@/app/actions/shell";
import { EmptyState, PageHeader } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { notifications, type Notification } from "@/db/schema";
import { NotificationPrefs } from "@/components/shell/NotificationPrefs";
import { ALWAYS_ON } from "@/lib/notify";
import { fmtWhen } from "@/lib/format";
import { requireMember } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Notifications" };

const NOTE_TYPES: [Notification["type"], string][] = [
  ["assigned", "New leads given to me"],
  ["reassigned", "Leads moved to me"],
  ["re_enquiry", "My students enquiring again"],
  ["sla_breach", "Late first calls"],
  ["follow_up_due", "Follow-ups coming due"],
  ["overdue", "Overdue follow-ups"],
  ["appointment", "Appointments and reminders"],
  ["application", "Application updates"],
  ["document", "Documents received"],
  ["payment", "Fee payments"],
  ["stage_alert", "Admission milestones and commissions"],
  ["unassigned", "Leads and partners waiting for someone"],
  ["automation", "Automation messages"],
  ["idle", "Team members idle while students wait (managers)"],
  ["daily_summary", "Daily team summary (owner and admins)"],
  ["task", "Tasks given to me and reminders"],
  ["escalation", "Students my team needs help with"],
  ["announcement", "Announcements"],
];

export default async function Notifications() {
  const { me, db } = await requireMember({ partner: true });
  const list = await db.select().from(notifications).where(eq(notifications.memberId, me.id)).orderBy(desc(notifications.createdAt)).limit(200);
  const now = new Date();
  return (
    <>
      <PageHeader title="Notifications" description="New and reassigned leads, repeat enquiries, late first calls and admission milestones.">
        <form
          action={async () => {
            "use server";
            await markNotificationsRead();
          }}
        >
          <Button size="sm" variant="outline">
            Mark all read
          </Button>
        </form>
      </PageHeader>
      <details className="rounded-2xl border bg-card p-4 shadow-card">
        <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium">
          <Settings2 className="size-4 text-primary" aria-hidden /> Choose what you&apos;re notified about
          {me.notifyMute.length ? <span className="text-xs font-normal text-muted-foreground">({me.notifyMute.length} turned off)</span> : null}
        </summary>
        <div className="pt-4">
          <NotificationPrefs options={NOTE_TYPES.map(([k, l]) => [k, l, ALWAYS_ON.includes(k)])} muted={me.notifyMute} />
        </div>
      </details>
      {list.length === 0 ? (
        <EmptyState title="No notifications yet" icon={Bell} />
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {list.map((n) => (
            <li key={n.id} className={cn(!n.readAt && "bg-accent/50")}>
              <Link href={noteHref(n)} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 hover:bg-accent">
                <span>
                  <span className="font-medium">{n.title}</span>
                  {n.body ? <span className="ml-2 text-sm text-muted-foreground">{n.body}</span> : null}
                </span>
                <span className="text-xs text-muted-foreground">{fmtWhen(n.createdAt, now)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
