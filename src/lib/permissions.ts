import type { Role, TeamMember } from "../db/schema.ts";

export const PERMISSIONS = {
  "leads.view_all": "See all leads",
  "leads.view_branch": "See leads of their branch",
  "leads.view_team": "See leads of teams they lead",
  "leads.view_own": "See their own leads",
  "leads.edit": "Log calls, change stages, edit details",
  "leads.assign": "Give leads to people",
  "leads.import": "Import leads from CSV",
  "leads.export": "Download leads as CSV",
  "leads.delete": "Delete leads",
  "reports.view": "See dashboards and reports",
  "campaigns.view": "See campaign results",
  "team.manage": "Add and edit employees and teams",
  "leads.view_source": "See where leads came from (source, campaign, ad, spend)",
  "leads.view_phone": "See full phone numbers (others see them hidden until they press Call)",
  "partners.view": "See partners and their students",
  "partners.manage": "Add and edit partners",
  "payments.manage": "Record fees and pay partner commission",
  "portal.partner": "Partner portal: only their own students",
  "settings.manage": "Change settings, stages and rules",
  "outreach.send": "Make and send campaigns (email, WhatsApp, SMS, voice)",
} as const;
export type Permission = keyof typeof PERMISSIONS;
/** Everything an internal admin can have. The partner portal is only for partner logins. */
export const ALL_PERMISSIONS = (Object.keys(PERMISSIONS) as Permission[]).filter((p) => p !== "portal.partner");

export const ROLE_LABEL: Record<Role, string> = {
  super_admin: "Super admin",
  admin: "Administrator",
  director: "Director",
  branch_manager: "Branch manager",
  team_leader: "Team leader",
  counsellor: "Admission counsellor",
  admissions_officer: "Admissions officer",
  marketing_manager: "Marketing manager",
  finance: "Finance",
  partner: "Admission partner",
};

export const DEFAULT_ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  super_admin: ALL_PERMISSIONS,
  admin: ALL_PERMISSIONS.filter((p) => p !== "leads.view_source"), // lead source is the owner's only, unless granted; admins see phone numbers
  director: ["leads.view_all", "leads.export", "reports.view", "campaigns.view", "partners.view"],
  branch_manager: ["leads.view_branch", "leads.edit", "leads.assign", "leads.import", "leads.export", "reports.view", "campaigns.view", "partners.view"],
  team_leader: ["leads.view_team", "leads.edit", "leads.assign", "leads.delete", "reports.view"],
  counsellor: ["leads.view_own", "leads.edit"],
  admissions_officer: ["leads.view_all", "leads.edit"],
  marketing_manager: ["leads.view_all", "leads.import", "leads.export", "reports.view", "campaigns.view", "partners.view", "outreach.send"],
  finance: ["leads.view_all", "reports.view", "partners.view", "payments.manage"],
  partner: ["portal.partner"],
};

/** A signed-in member with what their role allows. */
export type Actor = TeamMember & { perms: readonly Permission[] };

export function can(a: Actor, p: Permission) {
  return a.perms.includes(p);
}

export function actorOf(m: TeamMember, perms?: readonly string[] | null): Actor {
  const list = (perms ?? DEFAULT_ROLE_PERMISSIONS[m.role]).filter((p): p is Permission => p in PERMISSIONS);
  // Super admins always keep everything, so nobody can lock the system.
  if (m.role === "super_admin") return { ...m, perms: ALL_PERMISSIONS };
  // A partner login only ever gets the portal, whatever the table says.
  if (m.role === "partner") return { ...m, perms: m.partnerId ? ["portal.partner"] : [] };
  return { ...m, perms: list.filter((p) => p !== "portal.partner") };
}

/**
 * Permissions added after a role was first saved. The seed gives each role the new ones from its defaults once,
 * so existing databases get them without overwriting choices made in Settings.
 */
export const PERMISSION_ROLLOUTS: { id: string; perms: Permission[] }[] = [
  { id: "2026-12-partners", perms: ["partners.view", "partners.manage", "payments.manage"] },
  { id: "2026-12-teamlead-delete", perms: ["leads.delete"] },
  { id: "2026-12-outreach", perms: ["outreach.send"] },
];
