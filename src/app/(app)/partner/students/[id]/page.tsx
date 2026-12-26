import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { fmtDay } from "@/lib/format";
import {MILESTONES, portalData } from "@/lib/partnerPortal";
import { portalPartner } from "@/lib/server/partnerSession";
import { rupees } from "@/lib/server/analytics";
import { requireMember } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Student" };

const APP_LABEL: Record<string, string> = { draft: "Started", ready: "Being prepared", submitted: "Submitted", under_review: "With the university", info_requested: "University asked for more", on_hold: "On hold", accepted: "Offer received", rejected: "Not accepted", withdrawn: "Withdrawn" };

/** One referred student, as the partner may see them: progress and commission, no internal notes. */
export default async function PartnerStudent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { me, db } = await requireMember({ partner: true });
  const p = await portalPartner(db, me);
  const { students, apps, pays } = await portalData(db, p.id);
  // Only this partner's own students: anything else is not found, never "forbidden".
  const s = students.find((x) => x.id === id);
  if (!s) notFound();
  const myApps = apps.filter((a) => a.leadId === s.id);
  const myPays = s.payoutId ? pays.filter((x) => x.payoutId === s.payoutId) : [];
  return (
    <>
      <Link href="/partner/students" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
        <ChevronLeft className="size-4" /> My students
      </Link>
      <PageHeader eyebrow={`S-${s.ref}`} title={s.name} description={`Referred ${fmtDay(s.createdAt)}. ${[s.course, s.university].filter(Boolean).join(", ")}`} />
      <section className="rounded-2xl border bg-card p-5 shadow-card" aria-label="Progress">
        <h2 className="mb-4 font-display text-lg">Progress</h2>
        {s.closed ? <p className="mb-3 rounded-lg bg-muted px-3 py-2 text-sm">This student did not go ahead ({s.closed.toLowerCase()}).</p> : null}
        <ol className="grid gap-2 sm:grid-cols-7">
          {MILESTONES.map((m, i) => (
            <li key={m} className={cn("rounded-lg border px-3 py-2 text-sm", i <= s.step && !s.closed ? "border-success/40 bg-success/10 font-medium" : "text-muted-foreground", i === s.step && !s.closed && "ring-2 ring-success/40")} aria-current={i === s.step ? "step" : undefined}>
              <span className="block text-xs tabular">{i + 1}</span>
              {m}
            </li>
          ))}
        </ol>
        {myApps.length ? (
          <ul className="mt-4 flex flex-col gap-1 text-sm">
            {myApps.map((a, i) => (
              <li key={i}>
                Application: {a.course}, {a.university}: <b>{APP_LABEL[a.status] ?? a.status}</b>
                {a.submittedAt ? <span className="text-muted-foreground">, submitted {fmtDay(a.submittedAt)}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <section className="rounded-2xl border bg-card p-5 shadow-card" aria-label="Commission">
        <h2 className="mb-3 font-display text-lg">Commission</h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-muted-foreground">Status</dt>
            <dd className="font-semibold">{s.commission.label}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Amount</dt>
            <dd className="font-semibold tabular">{s.commission.amountPaise != null ? rupees(s.commission.amountPaise) : "–"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Approved on</dt>
            <dd>{s.commission.approvedAt ? fmtDay(new Date(s.commission.approvedAt)) : "–"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Paid</dt>
            <dd className="tabular">{s.commission.paidPaise ? rupees(s.commission.paidPaise) : "–"}</dd>
          </div>
        </dl>
        {myPays.length ? (
          <ul className="mt-4 flex flex-col divide-y text-sm">
            {myPays.map((x) => (
              <li key={x.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>
                  {x.paidOn.split("-").reverse().join("/")}, {x.method ?? "payment"}, ref {x.reference}
                </span>
                <span className={cn("tabular", x.status === "failed" && "text-destructive")}>
                  {rupees(x.amountPaise)} {x.status === "failed" ? "failed" : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {s.commission.status === "none" ? <p className="mt-3 text-sm text-muted-foreground">Commission is booked when the student&apos;s admission is confirmed, then approved and paid by our team.</p> : null}
        <p className="mt-4 text-sm">
          Something wrong? <Link href={`/partner/help?student=${s.id}`} className="underline">Ask our team</Link>.
        </p>
      </section>
    </>
  );
}
