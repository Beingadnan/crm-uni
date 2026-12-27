import { can, type Actor, type Permission } from "./permissions.ts";

export type NavItem = { href: string; label: string; icon: string; group: string };

type Def = NavItem & { show: (a: Actor, ownsOpenLeads: boolean) => boolean };

const any = (...p: Permission[]) => (a: Actor) => p.some((x) => can(a, x));
const seesOthers = any("leads.view_all", "leads.view_branch", "leads.view_team");

const OWNER_ROLES = new Set(["super_admin", "admin"]);

/**
 * Whether someone does counselling themselves (My Dashboard, My Leads, Follow-Ups, calling).
 * Owners and admins only when "Receives leads" is on; students they still hold are flagged on
 * Overview to be assigned instead. Other managers also keep the pages while they hold students.
 */
export const worksLeads = (a: Actor, ownsOpenLeads = false) => {
  if (a.role === "partner") return false;
  if (OWNER_ROLES.has(a.role)) return a.receivesLeads;
  return a.receivesLeads || !seesOthers(a) || ownsOpenLeads;
};

/**
 * Fixed menus for the two everyday roles, so each sees only what their job needs. Pages are still
 * protected on the server; this only decides what is in the menu.
 */
const COUNSELLOR_MENU = ["/today", "/my-leads", "/follow-ups", "/tasks", "/junk", "/admissions"];
const LEADER_MENU = ["/team-today", "/leads", "/tasks", "/junk", "/admissions", "/reports", "/announcements"];
/**
 * The owner's and admins' menu: only the pages they open every day. Everything else is one click
 * from these pages (Junk and Upload on All Leads; Tasks, Help, Calendar and Announcements on Team
 * Today; Applications on Admissions; Campaigns on Reports; Teams on Employees; Import, Automation
 * and Integrations on Settings).
 */
const OWNER_MENU = ["/overview", "/team-today", "/leads", "/admissions", "/partners", "/outreach", "/reports", "/employees", "/settings"];
const OWN_WORK = ["/today", "/my-leads", "/follow-ups"];

/** The menu from the CRM plan (section 19). Only sections that are built, and only those the role may use. */
const NAV: Def[] = [
  { href: "/overview", label: "Overview", icon: "layout-dashboard", group: "Work", show: any("reports.view") },
  { href: "/team-today", label: "Team Today", icon: "activity", group: "Work", show: (a) => can(a, "reports.view") && seesOthers(a) },
  { href: "/today", label: "My Dashboard", icon: "sun", group: "Work", show: (a, o) => worksLeads(a, o) && (a.receivesLeads || can(a, "leads.edit")) },
  { href: "/leads", label: "All Leads", icon: "users", group: "Work", show: seesOthers },
  { href: "/partners", label: "Partners", icon: "handshake", group: "People", show: any("partners.view") },
  { href: "/my-leads", label: "My Leads", icon: "user-round", group: "Work", show: (a, o) => worksLeads(a, o) && (a.receivesLeads || can(a, "leads.view_own")) },
  { href: "/follow-ups", label: "Follow-Ups", icon: "alarm-clock", group: "Work", show: (a, o) => worksLeads(a, o) && any("leads.edit", "leads.view_own")(a) },
  { href: "/tasks", label: "Tasks", icon: "list-checks", group: "Work", show: (a) => a.role !== "partner" },
  { href: "/junk", label: "Junk", icon: "trash-2", group: "Work", show: any("leads.edit", "leads.view_all", "leads.view_branch", "leads.view_team") },
  { href: "/calendar", label: "Calendar", icon: "calendar", group: "Work", show: any("leads.edit", "leads.view_own", "leads.view_team", "leads.view_branch", "leads.view_all") },
  { href: "/pipeline", label: "Admission Pipeline", icon: "kanban", group: "Work", show: () => true },
  { href: "/applications", label: "Applications", icon: "file-text", group: "Admissions", show: any("leads.edit", "leads.view_all", "leads.view_branch", "leads.view_team") },
  { href: "/admissions", label: "Admissions", icon: "graduation-cap", group: "Admissions", show: any("leads.edit", "leads.view_all", "leads.view_branch", "leads.view_team", "payments.manage") },
  { href: "/campaigns", label: "Campaigns", icon: "megaphone", group: "Insights", show: (a) => can(a, "campaigns.view") && can(a, "leads.view_source") },
  { href: "/outreach", label: "Outreach", icon: "send", group: "Insights", show: (a) => a.role === "super_admin" || a.role === "admin" || can(a, "outreach.send") },
  { href: "/reports", label: "Reports & Analytics", icon: "chart-column", group: "Insights", show: any("reports.view") },
  { href: "/help", label: "Help Requests", icon: "life-buoy", group: "People", show: (a) => a.role !== "partner" && any("leads.assign", "team.manage")(a) },
  { href: "/announcements", label: "Announcements", icon: "megaphone", group: "People", show: (a) => a.role === "team_leader" || any("team.manage", "settings.manage")(a) },
  { href: "/employees", label: "Employees", icon: "id-card", group: "People", show: any("team.manage") },
  { href: "/teams", label: "Teams", icon: "users-round", group: "People", show: any("team.manage") },
  { href: "/import", label: "Import", icon: "upload", group: "Setup", show: any("leads.import") },
  { href: "/automation", label: "Automation", icon: "zap", group: "Setup", show: any("settings.manage") },
  { href: "/integrations", label: "Integrations", icon: "plug", group: "Setup", show: any("settings.manage") },
  { href: "/settings", label: "Settings", icon: "settings", group: "Setup", show: any("settings.manage") },
];

const PARTNER_NAV: NavItem[] = [
  { href: "/partner", label: "Dashboard", icon: "layout-dashboard", group: "Partner" },
  { href: "/partner/students", label: "My students", icon: "graduation-cap", group: "Partner" },
  { href: "/partner/add", label: "Add student", icon: "user-plus", group: "Partner" },
  { href: "/partner/commission", label: "Commission", icon: "badge-indian-rupee", group: "Partner" },
  { href: "/partner/help", label: "Help", icon: "life-buoy", group: "Partner" },
  { href: "/partner/profile", label: "My profile", icon: "user", group: "Partner" },
];

/** Labels that say whose leads you're looking at. */
function labelFor(a: Actor, n: NavItem) {
  if (n.href === "/reports" && a.role === "team_leader") return "Team Performance";
  if (n.href === "/admissions" && a.role === "counsellor") return "My Admissions";
  if (n.href !== "/leads") return n.label;
  if (can(a, "leads.view_all")) return "All Leads";
  if (can(a, "leads.view_branch")) return "Branch Leads";
  return "Team Leads";
}

/** Group order: daily work first, then the people you manage, then results, then setup. */
const GROUP_ORDER = ["Work", "Admissions", "People", "Insights", "Setup"];

export function navFor(a: Actor, ownsOpenLeads = false): NavItem[] {
  if (a.role === "partner") return PARTNER_NAV;
  const own = worksLeads(a, ownsOpenLeads);
  const fixed =
    a.role === "counsellor"
      ? COUNSELLOR_MENU
      : a.role === "team_leader"
        ? [...(own ? COUNSELLOR_MENU : []), ...LEADER_MENU.filter((h) => !own || h !== "/tasks")]
        : OWNER_ROLES.has(a.role)
          ? [...(own ? OWN_WORK : []), ...OWNER_MENU]
          : null;
  const items = NAV.filter((n) => (fixed ? fixed.includes(n.href) : true) && n.show(a, ownsOpenLeads)).map(
    ({ show: _show, ...n }) => (void _show, { ...n, label: labelFor(a, n) }),
  );
  // Fixed menus keep their own order (own work first); others go by group.
  return fixed
    ? items.sort((x, y) => fixed.indexOf(x.href) - fixed.indexOf(y.href))
    : items.sort((x, y) => GROUP_ORDER.indexOf(x.group) - GROUP_ORDER.indexOf(y.group));
}

/** Where someone lands after signing in. */
export function homeFor(a: Actor): string {
  if (a.role === "partner") return "/partner";
  if (worksLeads(a)) return "/today";
  // Managers of a team or branch start on who is working; owners and admins on the business view.
  if (can(a, "reports.view") && seesOthers(a) && !can(a, "leads.view_all")) return "/team-today";
  return can(a, "reports.view") ? "/overview" : "/today";
}

/** Pages left out of the owner's menu, and the menu item that leads to them (kept lit while there). */
const PARENT: Record<string, string> = {
  "/teams": "/employees",
  "/integrations": "/settings",
  "/automation": "/settings",
  "/import": "/settings",
  "/campaigns": "/reports",
  "/applications": "/admissions",
  "/junk": "/leads",
  "/pipeline": "/leads",
  "/tasks": "/team-today",
  "/help": "/team-today",
  "/calendar": "/team-today",
  "/announcements": "/team-today",
};
export function menuParent(path: string): string | undefined {
  const top = "/" + (path.split("/")[1] ?? "");
  return PARENT[top];
}
