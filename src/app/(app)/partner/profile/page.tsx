import Link from "next/link";
import { PageHeader } from "@/components/common/bits";
import { fmtDay, formatPhoneSafe } from "@/lib/format";
import { commissionText, PARTNER_STATUS_LABEL } from "@/lib/partners";
import { portalPartner } from "@/lib/server/partnerSession";
import { requireMember } from "@/lib/server/session";

export const metadata = { title: "My profile" };

export default async function PartnerProfile() {
  const { me, db } = await requireMember({ partner: true });
  const p = await portalPartner(db, me);
  const rows: [string, string][] = [
    ["Partner ID", `P-${p.code}`],
    ["Name", p.name],
    ["Organisation", p.company ?? "–"],
    ["Sign-in email", me.email],
    ["Contact email", p.email ?? "–"],
    ["Mobile", p.phone ? formatPhoneSafe(p.phone) : "–"],
    ["City", p.city ?? "–"],
    ["Account", PARTNER_STATUS_LABEL[p.status]],
    ["Commission", commissionText(p)],
    ["Partner since", p.joinedAt ? fmtDay(new Date(`${p.joinedAt}T12:00:00+05:30`)) : fmtDay(p.createdAt)],
  ];
  return (
    <>
      <PageHeader title="My profile" description="Your partner details as Success Mentorix has them." />
      <section className="max-w-2xl rounded-2xl border bg-card p-5 shadow-card">
        <dl className="grid grid-cols-[10rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="font-medium break-words">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-muted-foreground">
          To change your contact details or bank details, <Link href="/partner/help" className="underline">send us a request</Link> and our team will check and update them. Commission terms can only be changed by Success Mentorix.
        </p>
      </section>
    </>
  );
}
