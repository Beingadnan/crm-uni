import Link from "next/link";
import { Users } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/common/bits";
import { PersonAvatar } from "@/components/common/visual";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDay } from "@/lib/format";
import {MILESTONES, portalData } from "@/lib/partnerPortal";
import { portalPartner } from "@/lib/server/partnerSession";
import { rupees } from "@/lib/server/analytics";
import { requireMember } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "My students" };

const SHOWS = [
  ["", "All"],
  ["new", "New"],
  ["progress", "In progress"],
  ["submitted", "Application submitted"],
  ["admitted", "Admission confirmed"],
  ["closed", "Not converted"],
  ["c_pending", "Commission waiting"],
  ["c_approved", "Commission approved"],
  ["c_paid", "Commission paid"],
  ["c_none", "No commission yet"],
] as const;
const SORTS = [
  ["new", "Recently added"],
  ["old", "Oldest first"],
  ["updated", "Recently updated"],
  ["commission", "Highest commission"],
] as const;

export default async function PartnerStudents({ searchParams }: { searchParams: Promise<{ q?: string; show?: string; sort?: string }> }) {
  const { me, db } = await requireMember({ partner: true });
  const p = await portalPartner(db, me);
  const sp = await searchParams;
  const { students } = await portalData(db, p.id);
  const q = (sp.q ?? "").trim().toLowerCase().slice(0, 80);
  const digits = q.replace(/\D/g, "");
  const show = SHOWS.some(([k]) => k === sp.show) ? sp.show! : "";
  const sort = SORTS.some(([k]) => k === sp.sort) ? sp.sort! : "new";
  let list = students.filter((s) => {
    if (q && !(s.name.toLowerCase().includes(q) || (s.email ?? "").toLowerCase().includes(q) || (digits.length >= 4 && (s.phone ?? "").includes(digits)) || `s-${s.ref}` === q || String(s.ref) === q.replace(/^s-?/, ""))) return false;
    if (show === "new") return s.step === 0 && !s.closed;
    if (show === "progress") return !s.closed && s.step > 0 && s.step < 6;
    if (show === "submitted") return !s.closed && s.step >= 4 && s.step < 6;
    if (show === "admitted") return s.step === 6;
    if (show === "closed") return !!s.closed;
    if (show === "c_pending") return s.commission.status === "pending";
    if (show === "c_approved") return s.commission.status === "approved";
    if (show === "c_paid") return s.commission.status === "paid";
    if (show === "c_none") return s.commission.status === "none";
    return true;
  });
  if (sort === "old") list = [...list].reverse();
  if (sort === "updated") list = [...list].sort((a, b) => b.stageChangedAt.getTime() - a.stageChangedAt.getTime());
  if (sort === "commission") list = [...list].sort((a, b) => (b.commission.amountPaise ?? 0) - (a.commission.amountPaise ?? 0));
  const link = (o: Record<string, string>) => `/partner/students?${new URLSearchParams({ ...(q ? { q } : {}), ...(show ? { show } : {}), sort, ...o })}`;

  return (
    <>
      <PageHeader title="My students" description={`${list.length} of ${students.length} students you referred.`} />
      <form method="get" className="flex flex-wrap gap-2">
        <input name="q" defaultValue={sp.q ?? ""} placeholder="Search name, mobile, email or S-number" className="h-9 min-w-60 flex-1 rounded-md border bg-card px-3 text-sm" aria-label="Search" />
        {show ? <input type="hidden" name="show" value={show} /> : null}
        <select name="sort" defaultValue={sort} className="h-9 rounded-md border bg-card px-2 text-sm" aria-label="Sort">
          {SORTS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <button className="h-9 rounded-md border bg-card px-4 text-sm font-medium hover:bg-accent">Search</button>
      </form>
      <nav aria-label="Filter" className="flex flex-wrap gap-1.5">
        {SHOWS.map(([k, l]) => (
          <Link key={k} href={link({ show: k })} className={cn("rounded-full border px-3 py-1 text-sm", show === k ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent")}>
            {l}
          </Link>
        ))}
      </nav>
      {list.length ? (
        <div className="overflow-x-auto rounded-2xl border bg-card shadow-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Student</TableHead>
                <TableHead>Course</TableHead>
                <TableHead>Progress</TableHead>
                <TableHead>Commission</TableHead>
                <TableHead className="pr-5">Referred</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="pl-5">
                    <Link href={`/partner/students/${s.id}`} className="flex items-center gap-2 font-medium hover:underline">
                      <PersonAvatar name={s.name} size={26} /> {s.name}
                    </Link>
                    <span className="ml-9 text-xs text-muted-foreground">S-{s.ref}</span>
                  </TableCell>
                  <TableCell className="text-sm">{[s.course, s.university].filter(Boolean).join(", ") || "–"}</TableCell>
                  <TableCell className={cn("text-sm", s.closed && "text-muted-foreground")}>{s.closed ?? MILESTONES[s.step]}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">
                    {s.commission.amountPaise != null ? <b className="tabular">{rupees(s.commission.amountPaise)} </b> : null}
                    <span className="text-muted-foreground">{s.commission.label}</span>
                    {s.commission.paidOn ? <span className="block text-xs text-muted-foreground">paid {s.commission.paidOn.split("-").reverse().join("/")}</span> : null}
                  </TableCell>
                  <TableCell className="pr-5 text-sm whitespace-nowrap text-muted-foreground">{fmtDay(s.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <EmptyState title={students.length ? "No students match" : "No students yet"} icon={Users}>
          {students.length ? "Try another search or filter." : <Link href="/partner/add" className="underline">Add your first student</Link>}
        </EmptyState>
      )}
    </>
  );
}
