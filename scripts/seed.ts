// Adds the stages, the default role permissions and the first super admin. Safe to run more than once.
// Run: npm run db:seed   (CRM_OWNER_EMAIL and optionally CRM_OWNER_NAME in the environment)
import { getDb } from "../src/db/index.ts";
import { eq } from "drizzle-orm";
import { automations, ROLES, rolePermissions, settings, statuses, teamMembers } from "../src/db/schema.ts";
import { DEFAULT_AUTOMATIONS } from "../src/lib/automations.ts";
import { DEFAULT_STATUSES } from "../src/lib/defaults.ts";
import { DEFAULT_ROLE_PERMISSIONS, PERMISSION_ROLLOUTS } from "../src/lib/permissions.ts";

const db = await getDb();
for (const s of DEFAULT_STATUSES) await db.insert(statuses).values(s).onConflictDoNothing();
for (const role of ROLES) {
  await db.insert(rolePermissions).values({ role, permissions: DEFAULT_ROLE_PERMISSIONS[role] }).onConflictDoNothing();
}
// New permissions reach roles saved before they existed, once per rollout.
const [done] = await db.select().from(settings).where(eq(settings.key, "permissionRollouts"));
const applied = new Set((done?.value as string[] | undefined) ?? []);
for (const r of PERMISSION_ROLLOUTS) {
  if (applied.has(r.id)) continue;
  for (const role of ROLES) {
    const add = DEFAULT_ROLE_PERMISSIONS[role].filter((p) => r.perms.includes(p));
    if (!add.length) continue;
    const [row] = await db.select().from(rolePermissions).where(eq(rolePermissions.role, role));
    const next = [...new Set([...(row?.permissions ?? []), ...add])];
    await db.insert(rolePermissions).values({ role, permissions: next }).onConflictDoUpdate({ target: rolePermissions.role, set: { permissions: next, updatedAt: new Date() } });
  }
  applied.add(r.id);
  console.log(`Gave roles the new permissions from ${r.id}`);
}
await db.insert(settings).values({ key: "permissionRollouts", value: [...applied] }).onConflictDoUpdate({ target: settings.key, set: { value: [...applied], updatedAt: new Date() } });
// Ready-made automations, added once (removing one later is respected).
if (!applied.has("2026-12-default-automations")) {
  for (const a of DEFAULT_AUTOMATIONS) {
    const [exists] = await db.select({ id: automations.id }).from(automations).where(eq(automations.name, a.name));
    if (!exists) await db.insert(automations).values({ ...a, enabled: true });
  }
  applied.add("2026-12-default-automations");
  await db.insert(settings).values({ key: "permissionRollouts", value: [...applied] }).onConflictDoUpdate({ target: settings.key, set: { value: [...applied], updatedAt: new Date() } });
  console.log(`Added ${DEFAULT_AUTOMATIONS.length} ready-made automations`);
}
const owner = process.env.CRM_OWNER_EMAIL;
if (owner) {
  await db
    .insert(teamMembers)
    .values({ email: owner.toLowerCase(), name: process.env.CRM_OWNER_NAME || "Owner", role: "super_admin", receivesLeads: false })
    .onConflictDoNothing();
}
console.log(`Seeded ${DEFAULT_STATUSES.length} stages, ${ROLES.length} roles${owner ? " and the super admin" : ""}`);
process.exit(0);
