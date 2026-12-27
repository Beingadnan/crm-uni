import assert from "node:assert/strict";
import { test } from "node:test";
import type { TeamMember } from "../src/db/schema.ts";
import { homeFor, menuParent, navFor } from "../src/lib/nav.ts";
import { actorOf, DEFAULT_ROLE_PERMISSIONS } from "../src/lib/permissions.ts";

const who = (role: TeamMember["role"], receivesLeads: boolean) =>
  actorOf({ id: "00000000-0000-0000-0000-000000000001", name: "X", role, receivesLeads, partnerId: role === "partner" ? "00000000-0000-0000-0000-000000000002" : null } as TeamMember, DEFAULT_ROLE_PERMISSIONS[role]);
const hrefs = (a: ReturnType<typeof who>, owns = false) => navFor(a, owns).map((n) => n.href);

test("each role gets the menu for how they work", () => {
  const owner = who("super_admin", false);
  assert.ok(!hrefs(owner).includes("/my-leads") && !hrefs(owner).includes("/follow-ups") && !hrefs(owner).includes("/today"));
  // Only the pages the owner opens every day; the rest are linked from those pages.
  assert.deepEqual(hrefs(owner), ["/overview", "/team-today", "/leads", "/admissions", "/partners", "/outreach", "/reports", "/employees", "/settings"]);
  assert.equal(menuParent("/teams"), "/employees");
  assert.equal(menuParent("/integrations"), "/settings");
  assert.equal(menuParent("/leads/123"), undefined);
  assert.equal(homeFor(owner), "/overview");
  // The owner never gets the calling pages; students in their name are flagged on Overview instead.
  assert.ok(!hrefs(owner, true).includes("/my-leads"));
  assert.deepEqual(hrefs(who("super_admin", true)).slice(0, 3), ["/today", "/my-leads", "/follow-ups"]);

  const counsellor = who("counsellor", true);
  assert.equal(homeFor(counsellor), "/today");
  assert.deepEqual(hrefs(counsellor), ["/today", "/my-leads", "/follow-ups", "/tasks", "/junk", "/admissions"]);

  const leader = who("team_leader", false);
  assert.equal(homeFor(leader), "/team-today");
  assert.deepEqual(
    navFor(leader).map((n) => n.label),
    ["Team Today", "Team Leads", "Tasks", "Junk", "Admissions", "Team Performance", "Announcements"],
  );
  const callingLeader = who("team_leader", true);
  assert.equal(homeFor(callingLeader), "/today");
  assert.deepEqual(hrefs(callingLeader), ["/today", "/my-leads", "/follow-ups", "/tasks", "/junk", "/admissions", "/team-today", "/leads", "/reports", "/announcements"]);

  assert.deepEqual(hrefs(who("partner", false)), ["/partner", "/partner/students", "/partner/add", "/partner/commission", "/partner/help", "/partner/profile"]);
});
