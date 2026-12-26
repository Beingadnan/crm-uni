import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { CheckCircle2, FilePlus2, FileText, Hourglass, XCircle } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/common/bits";
import { Kpi, PersonAvatar } from "@/components/common/visual";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { applications, leads, teamMembers } from "@/db/schema";
import { APPLICATION_LABEL } from "@/lib/admissions";
import { fmtAgo } from "@/lib/format";
import { leadScope } from "@/lib/leadActions";
import { requireMember } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Applications" };

const HUE = { draft: 235, ready: 200, submitted: 282, under_review: 50, info_requested: 30, on_hold: 260, accepted: 155, rejected: 20, withdrawn: 260 } as const;
const OPEN = ["draft", "ready", "submitted", "under_review", "info_requested", "on_hold"];
const VIEWS = [
  ["open", "In progress"],
  ["draft", "Started"],
  ["ready", "Ready to submit"],
  ["submitted", "Submitted"],
  ["under_review", "Under review"],
  ["info_requested", "Asked for more"],
  ["accepted", "Offer received"],
  ["rejected", "Rejected"],
  ["withdrawn", "Withdrawn"],
  ["all", "All"],
] as const;

export default async function Applications({ searchParams }: { searchParams: Promise<{ view?: string; uni?: string }> }) {
  const { me, db } = await requireMember();
  const sp = await searchParams;
  const view = VIEWS.find((v) => v[0] === sp.view)?.[0] ?? "open";
  const scope = await leadScope(db, me);
  const now = new Date();
  const rows = await db
    .select({ a: applications, name: leads.name, ref: leads.ref, owner: teamMembers.name })
    .from(applications)
    .innerJoin(leads, eq(leads.id, applications.leadId))
    .leftJoin(teamMembers, eq(teamMembers.id, leads.ownerId))
    .where(and(scope, sp.uni ? eq(applications.university, sp.uni) : undefined))
    .orderBy(desc(applications.updatedAt))
    .limit(1000);
  const count = (k: string) => (k === "all" ? rows.length : k === "open" ? rows.filter((r) => OPEN.includes(r.a.status)).length : rows.filter((r) => r.a.status === k).length);
  const list = view === "all" ? rows : view === "open" ? rows.filter((r) => OPEN.includes(r.a.status)) : rows.filter((r) => r.a.status === view);
  // Needs attention: deadlines within 7 days, university waiting on us, offers without the student's answer, submissions quiet for 14 days.
  const today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const in7 = new Date(now.getTime() + 330 * 60_000 + 7 * 86_400_000).toISOString().slice(0, 10);
  const attention = rows
    .map((r) => {
      const a = r.a;
      const why =
        OPEN.includes(a.status) && a.status !== "submitted" && a.status !== "under_review" && a.deadline && a.deadline <= in7
          ? a.deadline < today
            ? `deadline passed ${a.deadline}`
            : `deadline ${a.deadline}`
          : a.status === "info_requested"
            ? "university asked for more"
            : a.status === "accepted" && !["Accepted", "Declined", "Expired"].includes(a.studentDecision ?? "")
              ? a.offerDeadline
                ? `offer reply due ${a.offerDeadline}`
                : "student hasn't answered the offer"
              : (a.status === "submitted" || a.status === "under_review") && now.getTime() - a.updatedAt.getTime() > 14 * 86_400_000
                ? "no university reply for 14+ days"
                : null;
      return why ? { ...r, why } : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .slice(0, 12);
  const unis = [...new Set(rows.map((r) => r.a.university))].sort();
  const [{ month }] = await db
    .select({ month: sql<number>`count(*) filter (where ${applications.submittedAt} >= date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')::int` })
    .from(applications)
    .innerJoin(leads, eq(leads.id, applications.leadId))
    .where(scope);
  const q = (o: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ view, uni: sp.uni, ...o })) if (v) p.set(k, v);
    return `/applications?${p}`;
  };

  return (
    <>
      <PageHeader title="Applications" description="Every student's application, from started to accepted. Open a student to change its status." />
      <section aria-label="Application numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="In progress" value={count("open")} icon={Hourglass} hue={235} href={q({ view: "open" })} />
        <Kpi label="Submitted this month" value={month} icon={FileText} hue={282} />
        <Kpi label="Offers received" value={count("accepted")} icon={CheckCircle2} hue={155} href={q({ view: "accepted" })} />
        <Kpi label="Rejected" value={count("rejected")} icon={XCircle} hue={20} href={q({ view: "rejected" })} />
      </section>
      {attention.length ? (
        <section aria-label="Needs attention" className="rounded-2xl border border-warning/40 bg-card p-4 shadow-card">
          <h2 className="mb-2 text-sm font-semibold">Needs attention</h2>
          <ul className="flex flex-col gap-1.5 text-sm">
            {attention.map(({ a, name, why }) => (
              <li key={a.id}>
                <Link href={`/leads/${a.leadId}`} className="font-medium hover:underline">
                  {name}
                </Link>{" "}
                <span className="text-muted-foreground">
                  {a.university}: {why}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        {VIEWS.map(([k, label]) => (
          <Link
            key={k}
            href={q({ view: k })}
            aria-current={view === k ? "page" : undefined}
            className={cn("inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent", view === k && "border-transparent bg-primary text-primary-foreground hover:bg-primary/90")}
          >
            {label}
            <span className={cn("rounded-full px-1.5 text-xs tabular", view === k ? "bg-white/20" : "bg-muted text-muted-foreground")}>{count(k)}</span>
          </Link>
        ))}
        {unis.length > 1 ? (
          <form method="get" action="/applications" className="ml-auto flex items-center gap-2">
            <input type="hidden" name="view" value={view} />
            <select name="uni" defaultValue={sp.uni ?? ""} className="h-8 rounded-md border bg-card px-2 text-sm" aria-label="University">
              <option value="">All universities</option>
              {unis.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
            <button className="h-8 rounded-md border bg-card px-3 text-sm hover:bg-accent">Filter</button>
          </form>
        ) : null}
      </div>
      {list.length ? (
        <div className="overflow-x-auto rounded-2xl border bg-card shadow-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Student</TableHead>
                <TableHead>Course</TableHead>
                <TableHead>Session</TableHead>
                <TableHead>App. no.</TableHead>
                <TableHead>Deadline</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Counsellor</TableHead>
                <TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map(({ a, name, ref, owner }) => (
                <TableRow key={a.id}>
                  <TableCell>
                    <Link href={`/leads/${a.leadId}`} className="flex items-center gap-2 font-medium hover:underline">
                      <PersonAvatar name={name} size={26} /> {name} <span className="text-xs font-normal text-muted-foreground">#{ref}</span>
                    </Link>
                  </TableCell>
                  <TableCell className="text-sm">
                    {a.course}, {a.university}
                  </TableCell>
                  <TableCell className="text-sm">{a.intake ?? "–"}</TableCell>
                  <TableCell className="text-sm">{a.appNo ?? "–"}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{a.deadline ?? "–"}</TableCell>
                  <TableCell>
                    <span style={{ "--h": HUE[a.status] } as React.CSSProperties} className="hue-soft rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap">
                      {APPLICATION_LABEL[a.status]}
                    </span>
                  </TableCell>
                  <TableCell className="text-sm">{owner ?? "–"}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap text-muted-foreground">{fmtAgo(a.updatedAt, now)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <EmptyState title={rows.length ? "Nothing in this view" : "No applications yet"} icon={FilePlus2}>
          {rows.length ? "Try another filter." : "Start one from a student's page, under Admission. It moves the student to Application Started on its own."}
        </EmptyState>
      )}
    </>
  );
}
