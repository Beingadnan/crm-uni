/**
 * Test data for trying every login on the real database, and its removal.
 *   node --env-file=.env.local scripts/test-data.ts add
 *   node --env-file=.env.local scripts/test-data.ts remove
 * Everything added is listed in the settings row "testData", so remove deletes exactly that and nothing else.
 * Test logins use @example.test addresses (a reserved domain: no real person can own them).
 */
import { eq, inArray, or, sql } from "drizzle-orm";
import { getDb } from "../src/db/index.ts";
import {
  activities,
  appointments,
  automationRuns,
  courses,
  adSpend,
  auditLog,
  intakeEvents,
  leads,
  notifications,
  partnerPayouts,
  partners,
  payments,
  routingRules,
  settings,
  tasks,
  teamMembers,
  teams,
  type TeamMember,
} from "../src/db/schema.ts";
import { intakeLead } from "../src/lib/intake.ts";
import { changeStage, logCall } from "../src/lib/leadActions.ts";
import { actorOf } from "../src/lib/permissions.ts";
import { getSettings } from "../src/lib/settings.ts";

type Saved = { members: string[]; teams: string[]; partners: string[]; leads: string[]; rules: string[]; spendCampaign: string };
const KEY = "testData";
const CAMPAIGN = "TEST campaign";
const mode = process.argv[2];
const db = await getDb();
const [prev] = await db.select().from(settings).where(eq(settings.key, KEY));

if (mode === "remove") {
  if (!prev) {
    console.log("No test data recorded. Nothing removed.");
    process.exit(0);
  }
  const s = prev.value as Saved;
  const n = await db.transaction(async (tx) => {
    // Also everything made while testing: test logins, TEST partners, and students named TEST,
    // brought by a test partner or owned by a test login.
    const none = "00000000-0000-0000-0000-000000000000";
    const extraM = (await tx.execute(sql`select id from team_members where email like 'test-%@example.test'`)) as unknown as { rows: { id: string }[] };
    const M: string[] = [...new Set([...s.members, ...extraM.rows.map((r) => r.id), none])];
    const extraP = (await tx.execute(sql`select id from partners where name like 'TEST %' or name like 'Test %' and notes = 'TEST DATA' or company like 'TEST %'`)) as unknown as { rows: { id: string }[] };
    const P = [...new Set([...s.partners, ...extraP.rows.map((r) => r.id), none])];
    const pLogins = (await tx.execute(sql`select id from team_members where partner_id in (${sql.join(P.map((x) => sql`${x}::uuid`), sql`, `)})`)) as unknown as { rows: { id: string }[] };
    M.push(...pLogins.rows.map((r) => r.id).filter((id) => !M.includes(id)));
    const extraL = (await tx.execute(
      sql`select id from leads where name like 'TEST %' or partner_id in (${sql.join(P.map((x) => sql`${x}::uuid`), sql`, `)}) or owner_id in (${sql.join(M.map((x) => sql`${x}::uuid`), sql`, `)})`,
    )) as unknown as { rows: { id: string }[] };
    const L = [...new Set([...s.leads, ...extraL.rows.map((r) => r.id), none])];
    await tx.delete(partnerPayouts).where(or(inArray(partnerPayouts.leadId, L), inArray(partnerPayouts.partnerId, P)));
    await tx.delete(automationRuns).where(inArray(automationRuns.leadId, L));
    await tx.delete(appointments).where(or(inArray(appointments.leadId, L), inArray(appointments.ownerId, M)));
    await tx.delete(courses).where(sql`${courses.name} like 'TEST %'`);
    await tx.delete(payments).where(inArray(payments.leadId, L));
    await tx.delete(tasks).where(or(inArray(tasks.leadId, L), inArray(tasks.assigneeId, M), inArray(tasks.createdBy, M), inArray(tasks.doneBy, M)));
    await tx.delete(notifications).where(or(inArray(notifications.leadId, L), inArray(notifications.memberId, M)));
    await tx.delete(activities).where(or(inArray(activities.leadId, L), inArray(activities.actorId, M)));
    await tx.delete(intakeEvents).where(or(inArray(intakeEvents.leadId, L), sql`${intakeEvents.idempotencyKey} like 'test-%'`));
    await tx.delete(auditLog).where(inArray(auditLog.actorId, M));
    const gone = await tx.delete(leads).where(inArray(leads.id, L)).returning({ id: leads.id });
    if (s.rules.length) await tx.delete(routingRules).where(inArray(routingRules.id, s.rules));
    await tx.delete(auditLog).where(inArray(auditLog.entityId, [...L, ...P]));
    await tx.update(teams).set({ leaderId: null }).where(inArray(teams.leaderId, M));
    await tx.delete(teamMembers).where(inArray(teamMembers.id, M));
    if (s.teams.length) await tx.delete(teams).where(inArray(teams.id, s.teams));
    await tx.delete(partners).where(inArray(partners.id, P));
    await tx.delete(adSpend).where(eq(adSpend.campaign, CAMPAIGN));
    await tx.delete(settings).where(eq(settings.key, KEY));
    return { gone: gone.length, M, P };
  });
  const { M, P } = n;
  console.log(`Removed test data: ${n.gone} students, ${M.length - 1} test logins, ${P.length - 1} partners, ${s.teams.length} teams.`);
  process.exit(0);
}

if (mode === "extras") {
  // Things added after the first round of test data: a TEST course and a TEST appointment.
  if (!prev) {
    console.log("Run add first.");
    process.exit(0);
  }
  await db
    .insert(courses)
    .values({ name: "TEST Online MBA", university: "Amity", department: "Management", level: "PG", campus: "Online", durationMonths: 24, feeTotalPaise: 10_000_000, feeNote: "TEST figure, not an official fee", documents: ["Graduation marksheet", "Photo ID (Aadhaar or PAN)"] })
    .onConflictDoNothing();
  const [asha] = await db.select().from(teamMembers).where(eq(teamMembers.email, "test-asha@example.test"));
  const [l] = asha ? await db.select().from(leads).where(eq(leads.ownerId, asha.id)).limit(1) : [];
  if (l) await db.insert(appointments).values({ leadId: l.id, ownerId: asha.id, kind: "counselling", startsAt: new Date(Math.ceil((Date.now() + 26 * 3_600_000) / 3_600_000) * 3_600_000), note: "TEST appointment" });
  console.log("Added a TEST course and a TEST appointment.");
  process.exit(0);
}

if (mode !== "add") {
  console.log("Use: add, extras or remove");
  process.exit(1);
}
if (prev) {
  console.log("Test data is already there. Run remove first if you want it fresh.");
  process.exit(0);
}

const saved: Saved = { members: [], teams: [], partners: [], leads: [], rules: [], spendCampaign: CAMPAIGN };
const shift = { workStart: "00:00", workEnd: "23:59", workDays: [0, 1, 2, 3, 4, 5, 6] };
const add = async (name: string, email: string, role: TeamMember["role"], extra: Partial<typeof teamMembers.$inferInsert> = {}) => {
  const [m] = await db.insert(teamMembers).values({ name, email, role, receivesLeads: false, ...shift, ...extra }).returning();
  saved.members.push(m.id);
  return m;
};

// Real counsellors who already exist keep getting leads too; the test ones join the rotation for now.
await add("Test Admin", "test-admin@example.test", "admin");
await add("Test Director", "test-director@example.test", "director");
await add("Test Marketing", "test-marketing@example.test", "marketing_manager");
await add("Test Finance", "test-finance@example.test", "finance");
await add("Test Admissions", "test-admissions@example.test", "admissions_officer");
const bm = await add("Test Branch Manager", "test-branch@example.test", "branch_manager", { branch: "Noida" });
const tl = await add("Test Team Leader", "test-leader@example.test", "team_leader", { branch: "Noida" });
const [team] = await db.insert(teams).values({ name: "TEST MBA team", branch: "Noida", leaderId: tl.id }).returning();
saved.teams.push(team.id);
await db.update(teamMembers).set({ teamId: team.id }).where(eq(teamMembers.id, tl.id));
const c1 = await add("Test Counsellor Asha", "test-asha@example.test", "counsellor", { teamId: team.id, receivesLeads: true, languages: ["Hindi", "English"] });
const c2 = await add("Test Counsellor Bilal", "test-bilal@example.test", "counsellor", { teamId: team.id, receivesLeads: true });
const c3 = await add("Test Counsellor Chetan", "test-chetan@example.test", "counsellor", { receivesLeads: true, dailyCap: 15 });
void bm;

const [pA] = await db
  .insert(partners)
  .values({ name: "Test Ravi Shukla", company: "TEST Shukla Education Point", city: "Lucknow", kind: "Education consultant", status: "active", commissionType: "flat", commissionValue: 500000, joinedAt: "2026-12-01", notes: "TEST DATA", managerId: tl.id })
  .returning();
const [pB] = await db
  .insert(partners)
  .values({ name: "Test Neelam Arora", company: "TEST Arora Career Centre", city: "Kanpur", kind: "Coaching centre", status: "active", commissionType: "percent", commissionValue: 1000, joinedAt: "2026-12-05", notes: "TEST DATA" })
  .returning();
const [pC] = await db.insert(partners).values({ name: "Test Faizan Ali", company: "TEST Bright Path Consultants", city: "Patna", status: "prospect", source: "website", notes: "TEST DATA" }).returning();
saved.partners.push(pA.id, pB.id, pC.id);
await add("TEST Shukla Education Point", "test-partner@example.test", "partner", { partnerId: pA.id });

const cfg = await getSettings(db);
const courseNames = cfg.courses.length ? cfg.courses : ["Online MBA", "Online BBA", "Online MCA", "Online BCA"];
const unis = cfg.universities.length ? cfg.universities : ["Amity"];
const names = ["Riya Sharma", "Aman Verma", "Priya Singh", "Rahul Gupta", "Sneha Patel", "Karan Mehta", "Pooja Yadav", "Vikas Kumar", "Neha Joshi", "Arjun Nair", "Simran Kaur", "Rohit Das", "Anjali Mishra", "Sahil Khan", "Divya Reddy", "Manish Tiwari", "Kavya Iyer", "Nikhil Jain", "Tanya Bose", "Harsh Agarwal", "Isha Kapoor", "Yash Pandey", "Meghna Rao", "Aditya Saxena", "Shreya Ghosh", "Varun Malhotra", "Nidhi Chauhan", "Gaurav Sinha", "Ritika Dubey", "Ankit Sharma"];
const cities = ["Lucknow", "Kanpur", "Noida", "Delhi", "Pune", "Jaipur", "Patna", "Indore"];
const camps = [
  ["meta", CAMPAIGN, "TEST MBA 25-40", "TEST Video A"],
  ["meta", CAMPAIGN, "TEST Broad", "TEST Static 1"],
  ["website", null, null, null],
  ["google_ads", CAMPAIGN, "TEST Search", null],
] as const;
const now = Date.now();
let i = 0;
for (const n of names) {
  const c = camps[i % camps.length];
  const viaPartner = i % 6 === 1 ? (i % 4 === 1 ? pA.id : pB.id) : null;
  const at = new Date(now - (names.length - 1 - i) * 0.5 * 86_400_000 - ((i * 37) % 300) * 60_000);
  const r = await intakeLead(
    db,
    {
      name: `TEST ${n}`,
      // 9000000xxx: an obviously made-up block; WhatsApp and calls are only links, nothing is sent.
      phone: String(9000000101 + i * 11),
      city: cities[i % cities.length],
      course: courseNames[i % courseNames.length],
      university: unis[i % unis.length],
      qualification: i % 3 ? "Graduate" : "12th",
      intake: cfg.intakes[i % Math.max(1, cfg.intakes.length)] ?? "",
      campaign: viaPartner ? "" : (c[1] ?? ""),
      adSet: viaPartner ? "" : (c[2] ?? ""),
      adName: viaPartner ? "" : (c[3] ?? ""),
      sourceDetail: "TEST DATA",
      consent: true,
    },
    { source: viaPartner ? "partner" : c[0], cfg, now: at, idempotencyKey: `test-${i}`, partnerId: viaPartner },
  );
  if (r.result === "created") saved.leads.push(r.leadId);
  i++;
}

const rows = await db.select().from(leads).where(inArray(leads.id, saved.leads));
const people = new Map((await db.select().from(teamMembers)).map((m) => [m.id, actorOf(m)]));
const plan = ["interested", "counselling_scheduled", "application_started", "application_submitted", "documents_pending", "admitted", "enrolled", "not_interested", "contacted", "interested"];
let k = 0;
for (const l of rows.sort((a, b) => a.ref - b.ref).slice(0, 22)) {
  const me = l.ownerId ? people.get(l.ownerId) : undefined;
  if (!me) continue;
  const when = new Date(now - (k % 8) * 86_400_000);
  if (k % 4 === 3) await logCall(db, me, { leadId: l.id, outcome: "not_answered" }, cfg, when);
  else {
    const target = plan[k % plan.length];
    const follow = new Date(now + ((k % 6) - 2) * 3 * 3_600_000);
    await logCall(db, me, { leadId: l.id, outcome: "spoke", statusKey: "contacted", followUpAt: follow, priority: k % 5 === 0 ? "high" : undefined, note: "TEST: discussed course and fees." }, cfg, when);
    if (target !== "contacted") await changeStage(db, me, l.id, target, follow, when);
  }
  k++;
}
// A fee on a partner student, so % commission and the fees box show numbers.
const pb = rows.find((l) => l.partnerId === pB.id);
if (pb) await db.insert(payments).values({ leadId: pb.id, type: "initial", amountPaise: 6_000_000, paidOn: "2026-12-15", reference: "TEST-RCPT-1" });
for (let d = 0; d < 14; d++) {
  const day = new Date(now - d * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
  await db.insert(adSpend).values({ day, source: "meta", campaign: CAMPAIGN, adSet: "TEST MBA 25-40", adName: "TEST Video A", amountPaise: 30_000 + d * 1_000 }).onConflictDoNothing();
}
await db.insert(settings).values({ key: KEY, value: saved });
const owners = rows.map((l) => people.get(l.ownerId ?? "")?.name ?? "unassigned");
const spread = Object.entries(owners.reduce<Record<string, number>>((a, n) => ((a[n] = (a[n] ?? 0) + 1), a), {}));
console.log(`Added ${saved.leads.length} TEST students, ${saved.members.length} test logins, 3 partners. Shared out: ${spread.map(([n, c]) => `${n} ${c}`).join(", ")}`);
void c1; void c2; void c3;
process.exit(0);
