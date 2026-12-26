import Link from "next/link";
import { BadgeIndianRupee, CheckCircle2, Hourglass, Wallet } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { Kpi } from "@/components/common/visual";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDay } from "@/lib/format";
import {portalData, statement } from "@/lib/partnerPortal";
import { portalPartner } from "@/lib/server/partnerSession";
import { rupees } from "@/lib/server/analytics";
import { requireMember } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Commission" };

const istDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

function range(key: string | undefined, now: Date) {
  const t = istDay(now);
  const [y, m] = t.split("-").map(Number);
  const first = (yy: number, mm: number) => new Date(Date.UTC(yy, mm - 1, 1)).toISOString().slice(0, 10);
  const last = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10);
  if (key === "last_month") return { key, from: first(y, m - 1), to: last(y, m - 1), label: "Last month" };
  if (key === "quarter") return { key, from: first(y, m - 2), to: t, label: "Last 3 months" };
  if (key === "year") return { key, from: `${y}-01-01`, to: t, label: "This year" };
  return { key: "month", from: first(y, m), to: t, label: "This month" };
}

/** Every commission and payment for this partner, with a statement for a period. */
export default async function PartnerCommission({ searchParams }: { searchParams: Promise<{ show?: string; period?: string }> }) {
  const { me, db } = await requireMember({ partner: true });
  const p = await portalPartner(db, me);
  const sp = await searchParams;
  const { students, payouts, pays, totals } = await portalData(db, p.id);
  const r = range(sp.period, new Date());
  const st = statement(payouts, pays, r.from, r.to);
  const show = ["pending", "approved", "paid"].includes(sp.show ?? "") ? sp.show : "";
  const rows = students.filter((s) => s.commission.status !== "none" && (!show || s.commission.status === show));
  return (
    <>
      <PageHeader title="Commission" description="Commission is booked when a student's admission is confirmed. Our team then approves it and pays it. Each step shows here." />
      <section aria-label="Totals" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Waiting for approval" value={rupees(totals.pending)} icon={Hourglass} hue={68} href="/partner/commission?show=pending" />
        <Kpi label="Approved" value={rupees(totals.approved)} icon={CheckCircle2} hue={235} href="/partner/commission?show=approved" />
        <Kpi label="Paid" value={rupees(totals.paid)} icon={BadgeIndianRupee} hue={155} href="/partner/commission?show=paid" />
        <Kpi label="Still to be paid" value={rupees(totals.outstanding)} icon={Wallet} hue={30} />
      </section>

      <section className="overflow-x-auto rounded-2xl border bg-card shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 p-5 pb-2">
          <h2 className="font-display text-lg">By student</h2>
          <nav className="flex gap-1.5 text-sm" aria-label="Filter">
            {[["", "All"], ["pending", "Waiting"], ["approved", "Approved"], ["paid", "Paid"]].map(([k, l]) => (
              <Link key={k} href={`/partner/commission${k ? `?show=${k}` : ""}`} className={cn("rounded-full border px-3 py-1", show === k ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent")}>
                {l}
              </Link>
            ))}
          </nav>
        </div>
        {rows.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Student</TableHead>
                <TableHead>University</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Approved</TableHead>
                <TableHead className="pr-5">Paid</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="pl-5">
                    <Link href={`/partner/students/${s.id}`} className="font-medium hover:underline">
                      {s.name}
                    </Link>{" "}
                    <span className="text-xs text-muted-foreground">S-{s.ref}</span>
                  </TableCell>
                  <TableCell className="text-sm">{s.university ?? "–"}</TableCell>
                  <TableCell className="text-right font-semibold tabular">{s.commission.amountPaise != null ? rupees(s.commission.amountPaise) : "–"}</TableCell>
                  <TableCell className="text-sm">{s.commission.label}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{s.commission.approvedAt ? fmtDay(new Date(s.commission.approvedAt)) : "–"}</TableCell>
                  <TableCell className="pr-5 text-sm whitespace-nowrap">{s.commission.paidPaise ? `${rupees(s.commission.paidPaise)}${s.commission.paidOn ? `, ${s.commission.paidOn.split("-").reverse().join("/")}` : ""}` : "–"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="px-5 pb-5 text-sm text-muted-foreground">No commission here yet.</p>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border bg-card p-5 shadow-card">
          <h2 className="mb-3 font-display text-lg">Payment history</h2>
          {pays.length ? (
            <ul className="flex flex-col divide-y text-sm">
              {pays.map((x) => (
                <li key={x.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span>
                    PAY-{x.ref}, {x.paidOn.split("-").reverse().join("/")}, {x.method ?? "payment"}, ref {x.reference}
                  </span>
                  <span className={cn("font-semibold tabular", x.status === "failed" && "text-destructive")}>
                    {rupees(x.amountPaise)} {x.status === "failed" ? "(failed)" : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No payments yet.</p>
          )}
        </section>
        <section className="rounded-2xl border bg-card p-5 shadow-card">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg">Statement, {r.label.toLowerCase()}</h2>
            <form method="get" className="flex gap-1.5">
              <select name="period" defaultValue={r.key} className="h-8 rounded-md border bg-card px-2 text-sm" aria-label="Period">
                <option value="month">This month</option>
                <option value="last_month">Last month</option>
                <option value="quarter">Last 3 months</option>
                <option value="year">This year</option>
              </select>
              <button className="h-8 rounded-md border px-3 text-sm hover:bg-accent">Show</button>
            </form>
          </div>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            {[
              ["Opening balance", st.opening],
              ["New commission booked", st.eligible],
              ["Approved", st.approved],
              ["Payments received", st.paid],
              ["Closing balance", st.closing],
            ].map(([k, v]) => (
              <div key={k as string} className="contents">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="text-right font-semibold tabular">{rupees(v as number)}</dd>
              </div>
            ))}
          </dl>
          <a href={`/api/partner/statement?from=${r.from}&to=${r.to}`} className="mt-4 inline-block text-sm underline">
            Download as CSV
          </a>
          <p className="mt-2 text-xs text-muted-foreground">
            {r.from} to {r.to}. Balances count approved commission minus payments; commission still waiting for approval is not included.
          </p>
        </section>
      </div>
    </>
  );
}
