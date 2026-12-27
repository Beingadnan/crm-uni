"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Send,
  Activity,
  Trash2,
  BadgeIndianRupee,
  UserPlus,
  User,
  AlarmClock,
  LifeBuoy,
  ListChecks,
  ChartColumn,
  CalendarDays,
  FileText,
  Zap,
  GraduationCap,
  Handshake,
  IdCard,
  Kanban,
  LayoutDashboard,
  Megaphone,
  Menu,
  Plus,
  Plug,
  Settings,
  Sun,
  Upload,
  UserRound,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { PersonAvatar } from "@/components/common/visual";
import { menuParent, type NavItem } from "@/lib/nav";
import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = {
  "layout-dashboard": LayoutDashboard,
  sun: Sun,
  users: Users,
  "user-round": UserRound,
  "trash-2": Trash2,
  "alarm-clock": AlarmClock,
  kanban: Kanban,
  megaphone: Megaphone,
  send: Send,
  "chart-column": ChartColumn,
  "id-card": IdCard,
  "users-round": UsersRound,
  upload: Upload,
  plug: Plug,
  settings: Settings,
  handshake: Handshake,
  calendar: CalendarDays,
  "file-text": FileText,
  zap: Zap,
  "graduation-cap": GraduationCap,
  activity: Activity,
  "list-checks": ListChecks,
  "life-buoy": LifeBuoy,
  "badge-indian-rupee": BadgeIndianRupee,
  "user-plus": UserPlus,
  user: User,
};

/** Each menu item keeps its own colour, so people find things by colour as well as name. */
const ITEM_HUE: Record<string, number> = {
  "/overview": 282,
  "/team-today": 15,
  "/tasks": 120,
  "/announcements": 330,
  "/help": 0,
  "/partner": 282,
  "/partner/students": 200,
  "/partner/add": 150,
  "/partner/commission": 160,
  "/partner/help": 0,
  "/partner/profile": 235,
  "/today": 68,
  "/leads": 235,
  "/my-leads": 200,
  "/follow-ups": 25,
  "/pipeline": 305,
  "/calendar": 190,
  "/applications": 255,
  "/admissions": 145,
  "/junk": 15,
  "/automation": 60,
  "/partners": 160,
  "/campaigns": 340,
  "/reports": 250,
  "/employees": 190,
  "/teams": 140,
  "/import": 50,
  "/integrations": 320,
  "/settings": 270,
};

function Links({ items, counts, onNavigate }: { items: NavItem[]; counts: Record<string, { n: number; alert?: boolean }>; onNavigate?: () => void }) {
  const path = usePathname();
  const groups = [...new Set(items.map((i) => i.group))];
  return (
    <nav aria-label="Main" className="flex flex-col gap-5">
      {groups.map((g) => (
        <div key={g} className="flex flex-col gap-0.5">
          <p className="px-2.5 pb-1 text-[11px] font-medium text-sidebar-muted">{g}</p>
          {items
            .filter((i) => i.group === g)
            .map((i) => {
              const Icon = ICONS[i.icon] ?? Users;
              const own = (href: string) => path === href || (href !== "/" && href !== "/partner" && path.startsWith(`${href}/`) && !(href === "/leads" && path === "/leads/new"));
              // A page that isn't in this menu lights up the item that leads to it.
              const active = own(i.href) || (!items.some((x) => own(x.href)) && menuParent(path) === i.href);
              const c = counts[i.href];
              return (
                <Link
                  key={i.href}
                  href={i.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  style={{ "--h": ITEM_HUE[i.href] ?? 282 } as React.CSSProperties}
                  className={cn(
                    "group flex h-9 items-center gap-2.5 rounded-xl px-2 text-[13.5px] text-sidebar-foreground/90 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground",
                    active && "bg-white/95 font-semibold text-[oklch(0.3_0.12_280)] shadow-pop hover:bg-white dark:bg-white/14 dark:text-white",
                  )}
                >
                  <span className={cn("grid size-6 shrink-0 place-items-center rounded-lg", active ? "hue-chip" : "bg-white/10 text-sidebar-muted group-hover:hue-chip group-hover:text-white")}>
                    <Icon className="size-3.5" aria-hidden />
                  </span>
                  <span className="flex-1 truncate">{i.label}</span>
                  {c?.n ? (
                    <span
                      className={cn(
                        "min-w-5 rounded-md px-1.5 text-center text-[11px] font-semibold tabular",
                        c.alert ? "bg-rose-500 text-white" : active ? "bg-[oklch(0.94_0.03_285)] text-[oklch(0.35_0.1_280)]" : "bg-white/15 text-white",
                      )}
                    >
                      {c.n > 99 ? "99+" : c.n}
                    </span>
                  ) : null}
                </Link>
              );
            })}
        </div>
      ))}
    </nav>
  );
}

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 rounded-lg px-1.5 py-1 hover:bg-sidebar-accent">
      <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-amber-300 to-orange-500 text-[12px] font-extrabold text-[oklch(0.25_0.06_50)] shadow-pop" aria-hidden>
        SM
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate font-display text-sm font-bold">Success Mentorix</span>
        <span className="block text-[11px] text-sidebar-muted">Admissions CRM</span>
      </span>
    </Link>
  );
}

function Body({
  items,
  counts,
  user,
  onNavigate,
  canAdd = true,
}: {
  items: NavItem[];
  counts: Record<string, { n: number; alert?: boolean }>;
  user: { name: string; role: string };
  onNavigate?: () => void;
  canAdd?: boolean;
}) {
  return (
    <div className="flex h-full flex-col gap-4 px-3 py-4">
      <Brand />
      {canAdd ? (
        <Button asChild size="sm" className="h-9 justify-start gap-2 rounded-xl bg-gradient-to-r from-amber-300 to-orange-400 font-semibold text-[oklch(0.25_0.06_50)] shadow-pop hover:from-amber-200 hover:to-orange-300">
          <Link href="/leads/new" onClick={onNavigate}>
            <Plus /> New lead
          </Link>
        </Button>
      ) : null}
      <div className="-mx-1 flex-1 overflow-y-auto px-1">
        <Links items={items} counts={counts} onNavigate={onNavigate} />
      </div>
      <div className="flex items-center gap-2.5 rounded-xl border border-sidebar-border bg-sidebar-accent p-2">
        <PersonAvatar name={user.name} size={30} />
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-medium">{user.name}</p>
          <p className="truncate text-[11px] text-sidebar-muted">{user.role}</p>
        </div>
      </div>
    </div>
  );
}

type Props = { items: NavItem[]; counts: Record<string, { n: number; alert?: boolean }>; user: { name: string; role: string }; canAdd?: boolean };

export function Sidebar(props: Props) {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 bg-gradient-to-b from-sidebar to-sidebar-2 text-sidebar-foreground lg:block">
      <Body {...props} />
    </aside>
  );
}

export function MobileNav(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
          <Menu />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-72 border-sidebar-border bg-gradient-to-b from-sidebar to-sidebar-2 p-0 text-sidebar-foreground">
        <SheetTitle className="sr-only">Menu</SheetTitle>
        <Body {...props} onNavigate={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
}
