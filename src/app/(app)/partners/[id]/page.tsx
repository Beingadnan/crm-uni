import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { BadgeIndianRupee, ChevronLeft, GraduationCap, Mail, MapPin, Pencil, Phone, Users } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/common/bits";
import { Kpi, PersonAvatar, StagePill } from "@/components/common/visual";
import { PartnerDialog, PartnerLoginForm, PartnerRequestReply, PayoutActions } from "@/components/partners/PartnerForms";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { leads, partnerPayments, partnerPayouts, partnerRequests, partners, statuses, teamMembers } from "@/db/schema";
import { paidSoFar } from "@/lib/commission";
import { PARTNER_REQUEST_LABEL } from "@/lib/commissionMeta";
import { fmtAgo, formatPhoneSafe } from "@/lib/format";
import { leadScope } from "@/lib/leadActions";
import { commissionText, PARTNER_STATUS_LABEL, partnerStats } from "@/lib/partners";
import { can } from "@/lib/permissions";
import { rupees } from "@/lib/server/analytics";
import { requirePerm } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Partner" };

const PAYOUT = {
  pending: ["Waiting for approval", 68],
  approved: ["Approved", 235],
  paid: ["Paid", 160],
  on_hold: ["On hold", 30],
  rejected: ["Rejected", 20],
  cancelled: ["Cancelled", 260],
} as const;

export default async function PartnerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { me, db } = await requirePerm("partners.view");
  const [p] = await db.select().from(partners).where(eq(partners.id, id));
  if (!p) notFound();
  const scope = await leadScope(db, me);
  const now = new Date();
  const [students, payouts, sts, managers, logins] = await Promise.all([
    db
      .select({ l: leads, owner: teamMembers.name })
      .from(leads)
      .leftJoin(teamMembers, eq(teamMembers.id, leads.ownerId))
      .where(and(eq(leads.partnerId, p.id), scope))
      .orderBy(desc(leads.createdAt))
      .limit(500),
    db.select({ o: partnerPayouts, student: leads.name, ref: leads.ref }).from(partnerPayouts).leftJoin(leads, eq(leads.id, partnerPayouts.leadId)).where(eq(partnerPayouts.partnerId, p.id)).orderBy(desc(partnerPayouts.createdAt)),
    db.select().from(statuses).orderBy(asc(statuses.sort)),
    db
      .select({ id: teamMembers.id, name: teamMembers.name })
      .from(teamMembers)
      .where(and(eq(teamMembers.active, true), ne(teamMembers.role, "partner"), inArray(teamMembers.role, ["super_admin", "admin", "branch_manager", "team_leader", "marketing_manager"])))
      .orderBy(asc(teamMembers.name)),
    db.select().from(teamMembers).where(and(eq(teamMembers.role, "partner"), eq(teamMembers.partnerId, p.id))),
  ]);
  const st = (await partnerStats(db, [p.id])).get(p.id);
  const paidMap = await paidSoFar(db, payouts.map((x) => x.o.id));
  const paymentRows = await db.select().from(partnerPayments).where(eq(partnerPayments.partnerId, p.id)).orderBy(desc(partnerPayments.createdAt)).limit(50);
  const requests = await db.select({ r: partnerRequests, student: leads.name }).from(partnerRequests).leftJoin(leads, eq(leads.id, partnerRequests.leadId)).where(eq(partnerRequests.partnerId, p.id)).orderBy(desc(partnerRequests.createdAt)).limit(30);
  const stage = new Map(sts.map((s) => [s.key, s]));
  const manage = can(me, "partners.manage");
  const pay = can(me, "payments.manage");
  const login = logins[0] ? { email: logins[0].email, active: logins[0].active } : null;
  const manager = managers.find((m) => m.id === p.managerId);

  return (
    <>
      <Link href="/partners" className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" /> Partners
      </Link>
      <PageHeader
        eyebrow={`Partner P-${p.code}, ${PARTNER_STATUS_LABEL[p.status]}`}
        title={p.company || p.name}
        description={[p.company ? p.name : null, p.kind, p.city, commissionText(p)].filter(Boolean).join(", ")}
      >
        {manage ? (
          <PartnerDialog
            p={p}
            managers={managers}
            trigger={
              <Button size="sm" variant="outline">
                <Pencil /> Edit
              </Button>
            }
          />
        ) : null}
      </PageHeader>

      <section aria-label="Partner numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Students sent" value={st?.students ?? 0} icon={Users} hue={235} hint={<span>{st?.open ?? 0} still open</span>} />
        <Kpi label="Admitted" value={st?.admitted ?? 0} icon={GraduationCap} hue={305} hint={<span>{st?.students ? Math.round(((st.admitted ?? 0) / st.students) * 100) : 0}% of their students</span>} />
        <Kpi label="Commission due" value={rupees(st?.due ?? 0)} icon={BadgeIndianRupee} hue={68} />
        <Kpi label="Paid so far" value={rupees(st?.paid ?? 0)} icon={BadgeIndianRupee} hue={160} />
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 font-display">Students <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground tabular">{students.length}</span></CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              {students.length ? (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-6">Student</TableHead>
                        <TableHead>Course</TableHead>
                        <TableHead>Stage</TableHead>
                        <TableHead>Counsellor</TableHead>
                        <TableHead className="pr-6">Added</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {students.map(({ l, owner }) => {
                        const s = stage.get(l.statusKey);
                        return (
                          <TableRow key={l.id}>
                            <TableCell className="pl-6">
                              <Link href={`/leads/${l.id}`} className="flex items-center gap-2 font-medium hover:underline">
                                <PersonAvatar name={l.name} size={26} /> {l.name}
                              </Link>
                            </TableCell>
                            <TableCell className="text-sm">{[l.course, l.university].filter(Boolean).join(", ") || "–"}</TableCell>
                            <TableCell>{s ? <StagePill stageKey={s.key} label={s.label} tone={s.tone} /> : null}</TableCell>
                            <TableCell className="text-sm">{owner ?? <span className="text-warning">Not assigned</span>}</TableCell>
                            <TableCell className="pr-6 text-sm whitespace-nowrap text-muted-foreground">{fmtAgo(l.createdAt, now)}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <div className="px-6">
                  <EmptyState title="No students yet" icon={Users}>
                    Link a lead to this partner from the lead&apos;s page, or give the partner a login so they can add students themselves.
                  </EmptyState>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="font-display">Commission</CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              {payouts.length ? (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-6">Student</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Paid</TableHead>
                        <TableHead className="pr-6">
                          <span className="sr-only">Actions</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {payouts.map(({ o, student, ref }) => {
                        const [label, h] = PAYOUT[o.status];
                        return (
                          <TableRow key={o.id}>
                            <TableCell className="pl-6 font-medium">
                              {o.leadId ? <Link href={`/leads/${o.leadId}`} className="hover:underline">{student ?? "Student"}</Link> : "Student removed"}
                              {ref ? <span className="ml-1 text-xs text-muted-foreground">#{ref}</span> : null}
                            </TableCell>
                            <TableCell className={cn("text-right font-semibold tabular", !o.amountPaise && "text-warning")}>
                              {o.amountPaise ? rupees(o.amountPaise) : "Set amount"}
                              {o.calculatedPaise != null && o.calculatedPaise !== o.amountPaise ? <span className="block text-[11px] font-normal text-muted-foreground">worked out {rupees(o.calculatedPaise)}</span> : null}
                            </TableCell>
                            <TableCell>
                              <span style={{ "--h": h } as React.CSSProperties} className="hue-soft rounded-full px-2.5 py-0.5 text-xs font-semibold">
                                {label}
                              </span>
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground">
                              {o.status === "paid" ? `${o.reference ?? ""}${o.paidOn ? `, ${o.paidOn}` : ""}` : paidMap.get(o.id) ? `${rupees(paidMap.get(o.id)!)} of ${rupees(o.amountPaise)}` : "–"}
                              {o.reason ? <span className="block text-[11px]">{o.reason}</span> : null}
                            </TableCell>
                            <TableCell className="pr-6">{pay ? <PayoutActions o={o} paid={paidMap.get(o.id) ?? 0} /> : null}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <p className="px-6 text-sm text-muted-foreground">Nothing yet. A commission is booked here when one of their students is admitted ({commissionText(p).toLowerCase()}).</p>
              )}
            </CardContent>
          </Card>
          {paymentRows.length ? (
            <Card>
              <CardHeader>
                <CardTitle className="font-display">Payments</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col divide-y text-sm">
                  {paymentRows.map((x) => (
                    <li key={x.id} className="flex flex-wrap justify-between gap-2 py-2">
                      <span>
                        PAY-{x.ref}, {x.paidOn}, {x.method ?? "–"}, ref {x.reference}
                      </span>
                      <span className={cn("font-semibold tabular", x.status === "failed" && "text-destructive line-through")}>
                        {rupees(x.amountPaise)} {x.status === "failed" ? "(failed)" : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle className="font-display">Requests from this partner</CardTitle>
            </CardHeader>
            <CardContent>
              {requests.length ? (
                <ul className="flex flex-col gap-3">
                  {requests.map(({ r, student }) => (
                    <li key={r.id} className="rounded-lg border p-3 text-sm">
                      <p className="font-medium">
                        R-{r.ref}: {r.kind} <span className="text-xs font-normal text-muted-foreground">{PARTNER_REQUEST_LABEL[r.status]}, {r.createdAt.toISOString().slice(0, 10)}</span>
                      </p>
                      {student ? <p className="text-xs text-muted-foreground">Student: {student}</p> : null}
                      <p className="mt-1 whitespace-pre-wrap">{r.note}</p>
                      {r.response ? <p className="mt-1 rounded bg-muted px-2 py-1">Reply: {r.response}</p> : null}
                      {manage || pay ? <PartnerRequestReply id={r.id} status={r.status} /> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No questions or disputes from this partner.</p>
              )}
            </CardContent>
          </Card>
        </div>

        <aside className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="font-display">Contact</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm">
              <p className="flex items-center gap-2">
                <PersonAvatar name={p.name} size={26} /> {p.name}
              </p>
              {p.phone ? (
                <a href={`tel:+91${p.phone}`} className="flex items-center gap-2 hover:underline">
                  <Phone className="size-4 text-muted-foreground" /> {formatPhoneSafe(p.phone)}
                </a>
              ) : null}
              {p.email ? (
                <a href={`mailto:${p.email}`} className="flex items-center gap-2 break-all hover:underline">
                  <Mail className="size-4 shrink-0 text-muted-foreground" /> {p.email}
                </a>
              ) : null}
              {p.city ? (
                <p className="flex items-center gap-2">
                  <MapPin className="size-4 text-muted-foreground" /> {p.city}
                </p>
              ) : null}
              <p className="text-muted-foreground">Looked after by {manager?.name ?? "nobody yet"}{p.joinedAt ? `, joined ${p.joinedAt}` : ""}.</p>
              {p.notes ? <p className="rounded-lg bg-muted p-3 whitespace-pre-wrap">{p.notes}</p> : null}
            </CardContent>
          </Card>
          {manage && can(me, "team.manage") ? (
            <Card>
              <CardHeader>
                <CardTitle className="font-display">Partner login</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                <p className="text-sm text-muted-foreground">They see only their own students and their stage, and can add new students. They never see other partners or our leads.</p>
                <PartnerLoginForm partnerId={p.id} login={login} />
              </CardContent>
            </Card>
          ) : null}
        </aside>
      </div>
    </>
  );
}
