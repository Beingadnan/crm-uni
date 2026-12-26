// Local demo data for trying the CRM. Refuses to run against anything but a local database.
import { sql } from "drizzle-orm";
import { getDb } from "../src/db/index.ts";
import { adSpend, appointments, applications, automations, courses, leadDocuments, partners, payments, ROLES, rolePermissions, statuses, teamMembers, teams } from "../src/db/schema.ts";
import { DEFAULT_SETTINGS, DEFAULT_STATUSES } from "../src/lib/defaults.ts";
import { intakeLead } from "../src/lib/intake.ts";
import { DEFAULT_AUTOMATIONS } from "../src/lib/automations.ts";
import { changeStage, logCall } from "../src/lib/leadActions.ts";
import { actorOf, DEFAULT_ROLE_PERMISSIONS } from "../src/lib/permissions.ts";

const url = process.env.DATABASE_URL ?? "";
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error("demo data is for a local database only");
const db = await getDb();
await db.execute(sql`truncate automation_runs, automations, duplicate_dismissals, appointments, lead_documents, applications, courses, partner_payouts, payments, partners, notifications, activities, intake_events, audit_log, imports, leads, routing_rules, settings, team_members, teams, ad_spend restart identity cascade`);
for (const s of DEFAULT_STATUSES) await db.insert(statuses).values(s).onConflictDoNothing();
for (const r of ROLES) await db.insert(rolePermissions).values({ role: r, permissions: DEFAULT_ROLE_PERMISSIONS[r] }).onConflictDoNothing();

const all = { workStart: "00:00", workEnd: "23:59", workDays: [0, 1, 2, 3, 4, 5, 6] };
const add = async (name: string, email: string, role: (typeof ROLES)[number], extra = {}) =>
  (await db.insert(teamMembers).values({ name, email, role, ...all, ...extra }).returning())[0];
await add("Adnan Khan", "owner@example.test", "super_admin", { receivesLeads: false });
await add("Dev Director", "director@example.test", "director", { receivesLeads: false });
await add("Meera Marketing", "marketing@example.test", "marketing_manager", { receivesLeads: false });
const tl = await add("Tara Leader", "tara@example.test", "team_leader", { receivesLeads: false });
const [t] = await db.insert(teams).values({ name: "MBA team", branch: "Noida", leaderId: tl.id }).returning();
await db.update(teamMembers).set({ teamId: t.id }).where(sql`id = ${tl.id}`);
const asha = await add("Asha Counsellor", "asha@example.test", "counsellor", { teamId: t.id });
const bilal = await add("Bilal Counsellor", "bilal@example.test", "counsellor", { teamId: t.id });
await add("Chetan Counsellor", "chetan@example.test", "counsellor");
await add("Branch Manager", "bm@example.test", "branch_manager", { receivesLeads: false, branch: "Noida" });

const cfg = { ...structuredClone(DEFAULT_SETTINGS), courses: ["Online MBA", "Online BBA", "Online MCA", "Online BCA"], universities: ["Amity", "Manipal", "NMIMS", "Jain"], intakes: ["January 2027", "July 2027"] };
const names = ["Riya Sharma", "Aman Verma", "Priya Singh", "Rahul Gupta", "Sneha Patel", "Karan Mehta", "Pooja Yadav", "Vikas Kumar", "Neha Joshi", "Arjun Nair", "Simran Kaur", "Rohit Das", "Anjali Mishra", "Sahil Khan", "Divya Reddy", "Manish Tiwari", "Kavya Iyer", "Nikhil Jain", "Tanya Bose", "Harsh Agarwal", "Isha Kapoor", "Yash Pandey", "Meghna Rao", "Aditya Saxena", "Shreya Ghosh", "Varun Malhotra", "Nidhi Chauhan", "Gaurav Sinha", "Ritika Dubey", "Ankit Sharma", "Payal Thakur", "Sumit Rawat", "Komal Bhatt", "Deepak Yadav", "Swati Pillai", "Akash Chopra", "Rashmi Hegde", "Vivek Anand", "Ayesha Siddiqui", "Mohit Bansal"];
const cities = ["Lucknow", "Kanpur", "Noida", "Delhi", "Pune", "Jaipur", "Patna", "Indore"];
const camps = [["meta", "AmityMBA_v3", "MBA 25-40", "Video A"], ["meta", "GenericMBA", "Broad", "Static 1"], ["website", null, null, null], ["google_ads", "MBA Search", "Brand", null]] as const;
const [pA] = await db.insert(partners).values({ name: "Ravi Shukla", company: "Shukla Education Point", city: "Lucknow", kind: "Education consultant", status: "active", commissionType: "flat", commissionValue: 500000, joinedAt: "2026-11-02" }).returning();
const [pB] = await db.insert(partners).values({ name: "Neelam Arora", company: "Arora Career Centre", city: "Kanpur", kind: "Coaching centre", status: "active", commissionType: "percent", commissionValue: 1000, joinedAt: "2026-11-20" }).returning();
await db.insert(partners).values({ name: "Faizan Ali", company: "Bright Path Consultants", city: "Patna", kind: "Education consultant", status: "prospect", source: "website" });
await db.insert(partners).values({ name: "Sunita Rao", company: "Rao Study Centre", city: "Indore", kind: "Study centre", status: "agreement_sent" });
await add("Shukla Education Point", "partner@example.test", "partner", { receivesLeads: false, partnerId: pA.id });
await add("Farah Finance", "finance@example.test", "finance", { receivesLeads: false });
const now = Date.now();
let i = 0;
for (const name of names) {
  const c = camps[i % camps.length];
  // Oldest first, as leads really arrive, so the turn order is the real one.
  const at = new Date(now - (names.length - 1 - i) * 0.5 * 86_400_000 - (i * 37 % 300) * 60_000);
  await intakeLead(db, { name, phone: String(9811000000 + i * 7919), city: cities[i % cities.length], course: cfg.courses[i % 4], university: cfg.universities[i % 4], qualification: i % 3 ? "Graduate" : "12th", intake: cfg.intakes[i % 2], campaign: c[1], adSet: c[2], adName: c[3] }, { source: i % 5 === 1 ? "partner" : c[0], cfg, now: at, idempotencyKey: `demo-${i}`, partnerId: i % 5 === 1 ? (i % 2 ? pA.id : pB.id) : null });
  i++;
}
const leadsAll = (await db.execute(sql`select l.id, l.owner_id from leads l order by ref`)) as unknown as { rows: { id: string; owner_id: string }[] };
const people = new Map((await db.select().from(teamMembers)).map((m) => [m.id, actorOf(m)]));
const plan = ["interested", "counselling_scheduled", "application_started", "application_submitted", "documents_pending", "admitted", "enrolled", "not_interested", "contacted", "invalid"];
let k = 0;
for (const l of leadsAll.rows.slice(0, 30)) {
  const me = people.get(l.owner_id);
  if (!me) continue;
  const when = new Date(now - (k % 10) * 86_400_000);
  if (k % 4 === 3) await logCall(db, me, { leadId: l.id, outcome: "not_answered" }, cfg, when);
  else {
    const target = plan[k % plan.length];
    const follow = new Date(now + ((k % 6) - 2) * 3 * 3_600_000);
    await logCall(db, me, { leadId: l.id, outcome: "spoke", statusKey: "contacted", followUpAt: follow, priority: k % 7 === 0 ? "high" : undefined, note: "Discussed course and fees." }, cfg, when);
    if (target !== "contacted") await changeStage(db, me, l.id, target, follow, when);
  }
  k++;
}
const pb = (await db.execute(sql`select id from leads where partner_id = ${pB.id} order by ref limit 1`)) as unknown as { rows: { id: string }[] };
if (pb.rows[0]) await db.insert(payments).values({ leadId: pb.rows[0].id, type: "initial", amountPaise: 6000000, paidOn: "2026-12-10", reference: "RCPT-1042" });
for (let d = 0; d < 20; d++) {
  const day = new Date(now - d * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
  await db.insert(adSpend).values({ day, source: "meta", campaign: "AmityMBA_v3", adSet: "MBA 25-40", adName: "Video A", amountPaise: 17100 + d * 900 });
  await db.insert(adSpend).values({ day, source: "meta", campaign: "GenericMBA", adSet: "Broad", adName: "Static 1", amountPaise: 15900 });
}
for (const a of DEFAULT_AUTOMATIONS) await db.insert(automations).values({ ...a, enabled: true });
const [mba] = await db.insert(courses).values({ name: "Online MBA", university: "Amity", department: "Management", level: "PG", campus: "Online", durationMonths: 24, feeTotalPaise: 19_950_000, installments: [{ label: "Semester 1", amountPaise: 4_987_500 }, { label: "Semester 2", amountPaise: 4_987_500 }], feeNote: "Demo figure, not official", documents: ["Graduation marksheet", "Photo ID (Aadhaar or PAN)", "Passport-size photo"] }).returning();
await db.insert(courses).values({ name: "Online BBA", university: "Manipal", department: "Management", level: "UG", campus: "Online", durationMonths: 36, feeNote: "Demo course" });
const sample = (await db.execute(sql`select id, owner_id, status_key from leads where status_key in ('application_started','application_submitted','documents_pending','admitted','enrolled') order by ref`)) as unknown as { rows: { id: string; owner_id: string; status_key: string }[] };
for (const [n, l] of sample.rows.entries()) {
  const st = l.status_key === "application_started" ? "draft" : ["admitted", "enrolled"].includes(l.status_key) ? "accepted" : "submitted";
  await db.insert(applications).values({ leadId: l.id, courseId: mba.id, university: "Amity", course: "Online MBA", intake: "January 2027", appNo: `AMI-${1000 + n}`, status: st, submittedAt: st !== "draft" ? new Date(now - 86_400_000 * 3) : null, enrollmentNo: st === "accepted" ? `ENR-${2000 + n}` : null, admittedAt: st === "accepted" ? new Date(now - 86_400_000) : null, createdBy: l.owner_id });
  if (l.status_key === "documents_pending") {
    for (const [i, d] of ["Graduation marksheet", "Photo ID (Aadhaar or PAN)", "Passport-size photo"].entries()) await db.insert(leadDocuments).values({ leadId: l.id, name: d, status: i === 0 ? "verified" : i === 1 ? "received" : "pending" });
  }
}
const someone = (await db.execute(sql`select id, owner_id from leads where owner_id is not null order by ref limit 6`)) as unknown as { rows: { id: string; owner_id: string }[] };
for (const [i, l] of someone.rows.entries()) {
  await db.insert(appointments).values({ leadId: l.id, ownerId: l.owner_id, kind: i % 2 ? "call" : "counselling", startsAt: new Date(Math.ceil((now + (i - 1) * 26 * 3_600_000) / 3_600_000) * 3_600_000), durationMin: 30, note: i === 0 ? "Wants to bring a parent" : null });
}
console.log("Demo data ready:", names.length, "students;", asha.name, bilal.name, "in", t.name);
process.exit(0);
