import { CallReturn } from "@/components/leads/CallReturn";
import { AvailabilityControl } from "@/components/shell/AvailabilityControl";
import { and, eq, isNull, sql } from "drizzle-orm";
import { leads, notifications, statuses } from "@/db/schema";
import { MobileNav, Sidebar } from "@/components/shell/Sidebar";
import { NotificationsBell } from "@/components/shell/NotificationsBell";
import { SearchCommand } from "@/components/shell/SearchCommand";
import { ThemeToggle } from "@/components/shell/ThemeToggle";
import { UserMenu } from "@/components/shell/UserMenu";
import { navFor, worksLeads } from "@/lib/nav";
import { can, ROLE_LABEL } from "@/lib/permissions";
import { requireMember } from "@/lib/server/session";
import { isOnline } from "@/lib/presence";
import { cn } from "@/lib/utils";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { me, db } = await requireMember({ partner: true });

  // Only people who work leads get the New lead button; read-only roles and partners don't.
  const canAdd = me.role !== "partner" && can(me, "leads.edit");
  const now = new Date();
  const [[{ unread }], [{ owned, due, overdue }]] = await Promise.all([
    db.select({ unread: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.memberId, me.id), isNull(notifications.readAt))),
    db
      .select({
        owned: sql<number>`count(*)::int`,
        due: sql<number>`count(*) filter (where ${leads.nextFollowUpAt} <= ${now})::int`,
        overdue: sql<number>`count(*) filter (where ${leads.nextFollowUpAt} < ${new Date(now.getTime() - 15 * 60_000)})::int`,
      })
      .from(leads)
      .innerJoin(statuses, eq(statuses.key, leads.statusKey))
      .where(and(eq(leads.ownerId, me.id), eq(statuses.isClosed, false))),
  ]);
  // Owners and managers who don't work leads themselves only see the oversight pages.
  const doesLeadWork = worksLeads(me, owned > 0);
  const items = navFor(me, owned > 0);
  const counts = {
    "/today": { n: due, alert: overdue > 0 },
    "/follow-ups": { n: overdue, alert: overdue > 0 },
    "/notifications": { n: unread },
  };
  const user = { name: me.name, role: ROLE_LABEL[me.role] };
  // Read with the member row this request already loaded; no extra round trip.
  const availability = me.availability;
  const online = isOnline(me, now);
  const shiftEnd = endLabel(me.workEnd);
  return (
    <div className="min-h-screen">
      <CallReturn />
      <Sidebar items={items} counts={counts} user={user} canAdd={canAdd} />
      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-white/40 bg-header px-4 backdrop-blur-xl dark:border-white/5 sm:px-6">
          <MobileNav items={items} counts={counts} user={user} canAdd={canAdd} />
          <div className="flex-1">
            {me.role !== "partner" ? <SearchCommand /> : null}
          </div>
          {me.receivesLeads && me.role !== "partner" ? (
            <span
              className={cn("hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium md:inline-flex", online ? "bg-success/10 text-success" : "bg-muted text-muted-foreground")}
              title={online ? "You get new leads until your shift ends. Then you are signed out." : "New leads only go to people signed in during their shift."}
            >
              <span className={cn("size-1.5 rounded-full", online ? "bg-success" : "bg-muted-foreground")} aria-hidden />
              {online ? `Getting leads till ${shiftEnd}` : "Off shift, no new leads"}
            </span>
          ) : null}
          {doesLeadWork && (me.receivesLeads || can(me, "leads.edit")) ? <AvailabilityControl value={availability} /> : null}
          <ThemeToggle />
          <NotificationsBell initialUnread={unread} />
          <UserMenu name={me.name} email={me.email} role={ROLE_LABEL[me.role]} personal={doesLeadWork} helpDesk={me.role !== "partner" && (can(me, "leads.assign") || can(me, "team.manage"))} partner={me.role === "partner"} />
        </header>
        <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-6 sm:px-8">{children}</main>
      </div>
    </div>
  );
}

/** "18:00" → "6:00 pm". */
function endLabel(hm: string) {
  const [h, m] = hm.split(":").map(Number);
  if (!Number.isFinite(h)) return hm;
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")} ${h >= 12 ? "pm" : "am"}`;
}
