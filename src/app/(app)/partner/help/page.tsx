import { eq, desc } from "drizzle-orm";
import { PageHeader } from "@/components/common/bits";
import { PartnerRequestForm } from "@/components/partners/PartnerPortalForms";
import { leads, partnerRequests } from "@/db/schema";
import { PARTNER_REQUEST_LABEL } from "@/lib/commissionMeta";
import { fmtDay } from "@/lib/format";
import { portalPartner } from "@/lib/server/partnerSession";
import { requireMember } from "@/lib/server/session";

export const metadata = { title: "Help" };

/** Questions and disputes: the partner sees only their own, with our replies. */
export default async function PartnerHelp({ searchParams }: { searchParams: Promise<{ student?: string }> }) {
  const { me, db } = await requireMember({ partner: true });
  const p = await portalPartner(db, me);
  const sp = await searchParams;
  const [mine, reqs] = await Promise.all([
    db.select({ id: leads.id, name: leads.name, ref: leads.ref }).from(leads).where(eq(leads.partnerId, p.id)).orderBy(desc(leads.createdAt)).limit(500),
    db.select().from(partnerRequests).where(eq(partnerRequests.partnerId, p.id)).orderBy(desc(partnerRequests.createdAt)).limit(100),
  ]);
  const names = new Map(mine.map((m) => [m.id, m.name]));
  return (
    <>
      <PageHeader title="Help" description="Ask about a student, a commission or a payment. Our team replies here and you get a notification." />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <section className="rounded-2xl border bg-card p-5 shadow-card">
          <h2 className="mb-3 font-display text-lg">Your requests</h2>
          {reqs.length ? (
            <ul className="flex flex-col gap-3">
              {reqs.map((r) => (
                <li key={r.id} className="rounded-lg border p-3 text-sm">
                  <p className="font-medium">
                    R-{r.ref}: {r.kind}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      {PARTNER_REQUEST_LABEL[r.status]}, sent {fmtDay(r.createdAt)}
                    </span>
                  </p>
                  {r.leadId && names.get(r.leadId) ? <p className="text-xs text-muted-foreground">Student: {names.get(r.leadId)}</p> : null}
                  <p className="mt-1 whitespace-pre-wrap">{r.note}</p>
                  {r.response ? (
                    <p className="mt-2 rounded bg-muted px-2 py-1">
                      <b>Our reply:</b> {r.response}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No requests yet.</p>
          )}
        </section>
        <section className="rounded-2xl border bg-card p-5 shadow-card">
          <h2 className="mb-3 font-display text-lg">Ask our team</h2>
          <PartnerRequestForm students={mine.map((m) => ({ id: m.id, label: `${m.name} (S-${m.ref})` }))} defaultStudent={sp.student && names.has(sp.student) ? sp.student : ""} />
        </section>
      </div>
    </>
  );
}
