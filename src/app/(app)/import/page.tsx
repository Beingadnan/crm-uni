import { asc, desc, eq } from "drizzle-orm";
import { PageHeader } from "@/components/common/bits";
import { getSettings } from "@/lib/settings";
import { ImportForm } from "@/components/admin/ImportForm";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { imports, teamMembers } from "@/db/schema";
import { fmtWhen } from "@/lib/format";
import { SOURCE_LABEL } from "@/lib/intake";
import { visibleOwners } from "@/lib/leadActions";
import { can } from "@/lib/permissions";
import { requirePerm } from "@/lib/server/session";

export const metadata = { title: "Import" };

export default async function ImportPage() {
  const { me, db } = await requirePerm("leads.import");
  const owners = await visibleOwners(db, me);
  const [team, past] = await Promise.all([
    db.select().from(teamMembers).where(eq(teamMembers.active, true)).orderBy(asc(teamMembers.name)),
    db.select().from(imports).orderBy(desc(imports.createdAt)).limit(20),
  ]);
  const people = team.filter((t) => t.role !== "partner" && (owners === "all" || owners.includes(t.id))).map((t) => ({ id: t.id, name: t.name }));
  const sources = (["import", "portal", "referral", "walk_in", "phone", "landing_page", "google_lead_form", "meta", "other"] as const).map(
    (k) => [k, SOURCE_LABEL[k]] as [string, string],
  );
  return (
    <>
      <PageHeader title="Import leads" description="Move the Google Sheets CRM over, or add lists from events, portals and partners." />
      <ImportForm people={people} canAssign={can(me, "leads.assign")} sources={sources} customFields={(await getSettings(db)).customFields} />
      {past.length ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg">Import history</h2>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>File</TableHead>
                  <TableHead className="text-right">Rows</TableHead>
                  <TableHead className="text-right">New</TableHead>
                  <TableHead className="text-right">Repeats</TableHead>
                  <TableHead className="text-right">Skipped</TableHead>
                  <TableHead>Problems</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {past.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="whitespace-nowrap">{fmtWhen(p.createdAt)}</TableCell>
                    <TableCell>{p.filename}</TableCell>
                    <TableCell className="text-right tabular">{p.total}</TableCell>
                    <TableCell className="text-right tabular">{p.created}</TableCell>
                    <TableCell className="text-right tabular">{p.repeats}</TableCell>
                    <TableCell className="text-right tabular">{p.failed}</TableCell>
                    <TableCell className="max-w-72 text-xs text-muted-foreground">
                      {p.errors.length ? (
                        <details>
                          <summary className="cursor-pointer">See {p.errors.length}</summary>
                          <ul>
                            {p.errors.map((e) => (
                              <li key={e.row}>
                                Row {e.row}: {e.error}
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}
    </>
  );
}
