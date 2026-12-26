import Link from "next/link";
import { BadgeIndianRupee, CheckCircle2, CircleSlash, FileText, GraduationCap, Hourglass, UserPlus, Users, Wallet } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { Kpi } from "@/components/common/visual";
import { Button } from "@/components/ui/button";
import { fmtDay } from "@/lib/format";
import {MILESTONES, portalData } from "@/lib/partnerPortal";
import { portalPartner } from "@/lib/server/partnerSession";
import { rupees } from "@/lib/server/analytics";
import { requireMember } from "@/lib/server/session";

export const metadata = { title: "Partner dashboard" };

/** The partner's home: how many students, how far they got, and what commission is due or paid. */
export default async function PartnerHome() {
  const { me, db } = await requireMember({ partner: true });
  const p = await portalPartner(db, me);
  const { students, payouts, pays, totals } = await portalData(db, p.id);
  const recent = [...students].sort((a, b) => b.stageChangedAt.getTime() - a.stageChangedAt.getTime()).slice(0, 8);
  const byId = new Map(students.map((s) => [s.id, s]));
  const money = [
    ...payouts.filter((o) => o.status !== "cancelled").map((o) => ({ at: o.approvedAt ?? o.createdAt, text: o.status === "pending" ? "Commission waiting for approval" : o.status === "approved" ? "Commission approved" : o.status === "paid" ? "Commission paid" : o.status === "on_hold" ? "Commission on hold" : "Commission not payable", amount: o.amountPaise, who: o.leadId ? byId.get(o.leadId)?.name : null })),
    ...pays.map((x) => ({ at: new Date(`${x.paidOn}T12:00:00+05:30`), text: x.status === "paid" ? "Payment sent" : "Payment failed, will be retried", amount: x.amountPaise, who: x.payoutId ? byId.get(payouts.find((o) => o.id === x.payoutId)?.leadId ?? "")?.name : null })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 6);

  return (
    <>
      <PageHeader eyebrow={`Partner P-${p.code}`} title={`Welcome, ${p.name.split(" ")[0]}`} description="Your students and your commission, kept up to date by our team.">
        <Button asChild size="sm" className="bg-brand text-brand-foreground hover:bg-brand/90">
          <Link href="/partner/add">
            <UserPlus /> Add a student
          </Link>
        </Button>
      </PageHeader>

      <section aria-label="Your students" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Students referred" value={totals.referred} icon={Users} hue={235} href="/partner/students" />
        <Kpi label="New" value={totals.newOnes} icon={UserPlus} hue={200} href="/partner/students?show=new" />
        <Kpi label="In progress" value={totals.inProgress} icon={Hourglass} hue={68} href="/partner/students?show=progress" />
        <Kpi label="Applications submitted" value={totals.submitted} icon={FileText} hue={282} href="/partner/students?show=submitted" />
        <Kpi label="Admissions confirmed" value={totals.admitted} icon={GraduationCap} hue={155} href="/partner/students?show=admitted" />
        <Kpi label="Not converted" value={totals.notConverted} icon={CircleSlash} hue={20} href="/partner/students?show=closed" />
      </section>

      <section aria-label="Your commission" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Waiting for approval" value={rupees(totals.pending)} icon={Hourglass} hue={68} href="/partner/commission?show=pending" hint={<span>earned on admission, not yet approved</span>} />
        <Kpi label="Approved" value={rupees(totals.approved)} icon={CheckCircle2} hue={235} href="/partner/commission?show=approved" />
        <Kpi label="Paid" value={rupees(totals.paid)} icon={BadgeIndianRupee} hue={155} href="/partner/commission?show=paid" />
        <Kpi label="Still to be paid" value={rupees(totals.outstanding)} icon={Wallet} hue={30} href="/partner/commission" hint={<span>approved minus paid</span>} />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border bg-card p-5 shadow-card">
          <h2 className="mb-3 font-display text-lg">Recent student updates</h2>
          {recent.length ? (
            <ul className="flex flex-col divide-y text-sm">
              {recent.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <Link href={`/partner/students/${s.id}`} className="font-medium hover:underline">
                    {s.name}
                  </Link>
                  <span className="text-muted-foreground">
                    {s.closed ?? MILESTONES[s.step]}, {fmtDay(s.stageChangedAt)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              No students yet. <Link href="/partner/add" className="underline">Add your first student</Link>.
            </p>
          )}
        </section>
        <section className="rounded-2xl border bg-card p-5 shadow-card">
          <h2 className="mb-3 font-display text-lg">Recent commission updates</h2>
          {money.length ? (
            <ul className="flex flex-col divide-y text-sm">
              {money.map((m, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    {m.text}
                    {m.who ? <span className="text-muted-foreground">, {m.who}</span> : null}
                  </span>
                  <span className="tabular">
                    <b>{rupees(m.amount)}</b> <span className="text-muted-foreground">{fmtDay(m.at)}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Commission appears here once one of your students is admitted and our team books it.</p>
          )}
        </section>
      </div>
      {p.status !== "active" ? <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Your partner account is not active yet, so you can&apos;t add new students. Your existing students and commission stay here.</p> : null}
    </>
  );
}
