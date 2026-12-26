import { and, asc, eq, ne } from "drizzle-orm";
import { PageHeader } from "@/components/common/bits";
import { AddLeadForm } from "@/components/leads/ManageForms";
import { courses, teamMembers } from "@/db/schema";
import { visibleOwners } from "@/lib/leadActions";
import { can, ROLE_LABEL } from "@/lib/permissions";
import { requirePerm } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";

export const metadata = { title: "Add lead" };

export default async function NewLead() {
  const { me, db } = await requirePerm("leads.edit");
  const cfg = await getSettings(db);
  const catalogue = await db.select({ name: courses.name, university: courses.university }).from(courses).where(eq(courses.active, true));
  const courseList = [...new Set([...cfg.courses, ...catalogue.map((c) => c.name)])];
  const uniList = [...new Set([...cfg.universities, ...catalogue.map((c) => c.university)])];
  const canChoose = can(me, "leads.assign");
  let people: { id: string; label: string }[] = [];
  if (canChoose) {
    const owners = await visibleOwners(db, me);
    people = (await db.select().from(teamMembers).where(and(eq(teamMembers.active, true), ne(teamMembers.role, "partner"))).orderBy(asc(teamMembers.name)))
      .filter((p) => p.id !== me.id && (owners === "all" || owners.includes(p.id)))
      .map((p) => ({ id: p.id, label: `${p.name} (${ROLE_LABEL[p.role]})` }));
  }
  return (
    <>
      <PageHeader title="Add a lead" description={canChoose ? "Phone enquiries, walk-ins, referrals and portals." : "Leads you add stay with you."} />
      <AddLeadForm people={people} canChoose={canChoose} lists={{ universities: uniList, courses: courseList, intakes: cfg.intakes }} />
    </>
  );
}
