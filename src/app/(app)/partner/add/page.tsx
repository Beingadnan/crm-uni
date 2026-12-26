import { PageHeader } from "@/components/common/bits";
import { PartnerStudentForm } from "@/components/partners/PartnerForms";
import { portalPartner } from "@/lib/server/partnerSession";
import { requireMember } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";

export const metadata = { title: "Add a student" };

export default async function PartnerAdd() {
  const { me, db } = await requireMember({ partner: true });
  const p = await portalPartner(db, me);
  const cfg = await getSettings(db);
  return (
    <>
      <PageHeader title="Add a student" description="Only the name and mobile are needed. You get a reference number straight away, and our counsellor calls the student." />
      <section className="max-w-2xl rounded-2xl border bg-card p-5 shadow-card">
        {p.status === "active" ? (
          <PartnerStudentForm lists={{ universities: cfg.universities, courses: cfg.courses }} />
        ) : (
          <p className="text-sm text-muted-foreground">Your partner account is not active yet. Once Success Mentorix activates it, you can add students here.</p>
        )}
      </section>
    </>
  );
}
