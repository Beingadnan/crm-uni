import { CallReturn } from "@/components/leads/CallReturn";
import { AvailabilityControl } from "@/components/shell/AvailabilityControl";
import { and, eq, isNull, sql } from "drizzle-orm";
import { leads, notifications, statuses, teamMembers } from "@/db/schema";
import { MobileNav, Sidebar } from "@/components/shell/Sidebar";
import { NotificationsBell } from "@/components/shell/NotificationsBell";
import { SearchCommand } from "@/components/shell/SearchCommand";
import { ThemeToggle } from "@/components/shell/ThemeToggle";
import { UserMenu } from "@/components/shell/UserMenu";
import { navFor, worksLeads } from "@/lib/nav";
import { can, ROLE_LABEL } from "@/lib/permissions";
import { requireMember } from "@/lib/server/session";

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
  const [{ availability } = { availability: "available" as const }] = await db.select({ availability: teamMembers.availability }).from(teamMembers).where(eq(teamMembers.id, me.id));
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
