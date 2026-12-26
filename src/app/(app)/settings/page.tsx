import Link from "next/link";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import { Plug, Upload, Zap } from "lucide-react";
import { PageHeader } from "@/components/common/bits";
import { CourseForm } from "@/components/admin/CourseForm";
import { BusinessForm, CustomFieldsEditor, GeneralForm, ListsForm, PermissionsForm, RuleForm, StageRow, TemplatesEditor } from "@/components/admin/SettingsForms";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { auditLog, courses, ROLES, rolePermissions, routingRules, sourceEnum, statuses, teamMembers, teams } from "@/db/schema";
import { REQUIRABLE } from "@/lib/automations";
import { fmtWhen } from "@/lib/format";
import { SOURCE_LABEL } from "@/lib/sources";
import { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS, ROLE_LABEL } from "@/lib/permissions";
import { requirePerm } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";

export const metadata = { title: "Settings" };

const TABS = [
  ["general", "Distribution and SLA"],
  ["business", "Business profile"],
  ["stages", "Stages"],
  ["routing", "Routing rules"],
  ["templates", "Templates"],
  ["courses", "Courses and fees"],
  ["lists", "Lists"],
  ["fields", "Custom fields"],
  ["roles", "Roles and permissions"],
  ["audit", "Audit log"],
] as const;

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { me, db } = await requirePerm("settings.manage");
  const want = (await searchParams).tab;
  const tab = TABS.find((t) => t[0] === want)?.[0] ?? "general";
  const cfg = await getSettings(db);
  let body: React.ReactNode = null;

  if (tab === "general") {
    const team = await db.select().from(teamMembers).where(and(eq(teamMembers.active, true), ne(teamMembers.role, "partner"))).orderBy(asc(teamMembers.name));
    body = <GeneralForm cfg={cfg} people={team.map((t) => ({ id: t.id, name: t.name }))} />;
  }
  if (tab === "lists") body = <ListsForm cfg={cfg} />;
  if (tab === "business") body = <BusinessForm cfg={cfg} />;
  if (tab === "fields") body = <CustomFieldsEditor initial={cfg.customFields} />;
  if (tab === "courses") {
    const list = await db.select().from(courses).orderBy(desc(courses.active), asc(courses.university), asc(courses.name));
    const lists = { universities: cfg.universities, campuses: cfg.campuses, departments: cfg.departments, documentTypes: cfg.documentTypes };
    body = (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          The courses you offer, with their fee structure and the documents each needs. Counsellors pick from these when starting an application, and the fee fills in by itself. Only enter fees the
          university officially publishes.
        </p>
        {list.map((c) => (
          <div key={c.id} className={c.active ? "" : "opacity-60"}>
            {!c.active ? <p className="mb-1 text-xs text-muted-foreground">Archived</p> : null}
            <CourseForm c={c} lists={lists} />
          </div>
        ))}
        <p className="font-medium">Add a course</p>
        <CourseForm lists={lists} />
      </div>
    );
  }
  if (tab === "stages") {
    const sts = await db.select().from(statuses).orderBy(asc(statuses.sort));
    const fields: [string, string][] = [...Object.entries(REQUIRABLE), ...cfg.customFields.map((c) => [`custom:${c.key}`, c.label] as [string, string])];
    const stageList = sts.map((s) => ({ key: s.key, label: s.label }));
    body = (
      <div className="flex flex-col gap-6">
        <p className="text-sm text-muted-foreground">
          Pipeline stages are the columns of the Admission Pipeline. Outcomes close a lead (Future Intake keeps a follow-up). Old Google Sheets
          status names still match these when importing.
        </p>
        {(["pipeline", "outcome"] as const).map((k) => (
          <section key={k}>
            <h3 className="mb-1 font-medium">{k === "pipeline" ? "Pipeline stages" : "Outcomes"}</h3>
            {sts.filter((s) => s.kind === k).map((s) => (
              <StageRow key={s.key} st={s} fields={fields} stages={stageList} />
            ))}
          </section>
        ))}
        <section>
          <h3 className="mb-1 font-medium">Add a stage</h3>
          <StageRow fields={fields} stages={stageList} />
        </section>
      </div>
    );
  }
  if (tab === "routing") {
    const [rules, team, ts] = await Promise.all([
      db.select().from(routingRules).orderBy(asc(routingRules.priority)),
      db.select().from(teamMembers).where(and(eq(teamMembers.active, true), eq(teamMembers.receivesLeads, true))).orderBy(asc(teamMembers.name)),
      db.select().from(teams).orderBy(asc(teams.name)),
    ]);
    const people = team.map((t) => ({ id: t.id, name: t.name }));
    const teamOpts = ts.map((t) => ({ id: t.id, name: t.name }));
    const branches = [...new Set([...ts.map((t) => t.branch), ...team.map((t) => t.branch)].filter(Boolean) as string[])].sort();
    const sources = sourceEnum.enumValues.map((s) => [s, SOURCE_LABEL[s]] as [string, string]);
    body = (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          Optional. A lead matching a rule is shared only among that rule&apos;s people, teams or branch, using the sharing method from the first tab, within their shifts and limits.
          The first matching rule wins. If nobody in the rule can take it, it goes to everyone. Use these for course, source, state, city, campaign, language, priority or
          branch-based distribution.
        </p>
        {rules.map((r) => (
          <RuleForm key={r.id} rule={r} people={people} teams={teamOpts} branches={branches} sources={sources} />
        ))}
        <p className="font-medium">New rule</p>
        <RuleForm people={people} teams={teamOpts} branches={branches} sources={sources} />
      </div>
    );
  }
  if (tab === "templates") {
    const sts = await db.select().from(statuses).orderBy(asc(statuses.sort));
    body = <TemplatesEditor cfg={cfg} stages={sts.filter((s) => s.active).map((s) => ({ key: s.key, label: s.label }))} />;
  }
  if (tab === "roles") {
    const rows = await db.select().from(rolePermissions);
    const by = new Map(rows.map((r) => [r.role, r.permissions]));
    const all = Object.entries(PERMISSIONS) as [string, string][];
    body = (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          {me.role === "super_admin" ? "Tick what each role may do. Changes apply on the next page load." : "Only a super admin can change these."}{" "}
          Super admins always have everything.
        </p>
        <div className="grid gap-4 xl:grid-cols-2">
          {ROLES.filter((r) => r !== "partner").map((r) => (
            <PermissionsForm key={r} role={r} label={ROLE_LABEL[r]} perms={by.get(r) ?? DEFAULT_ROLE_PERMISSIONS[r]} all={all} locked={me.role !== "super_admin" || r === "super_admin"} />
          ))}
        </div>
      </div>
    );
  }
  if (tab === "audit") {
    const [rows, team] = await Promise.all([db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(200), db.select().from(teamMembers)]);
    const who = new Map(team.map((t) => [t.id, t.name]));
    body = (
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>What</TableHead>
              <TableHead>Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-nowrap">{fmtWhen(r.createdAt)}</TableCell>
                <TableCell>{r.actorId ? who.get(r.actorId) : "System"}</TableCell>
                <TableCell>{r.action}</TableCell>
                <TableCell className="max-w-md truncate font-mono text-xs text-muted-foreground" title={JSON.stringify(r.data)}>
                  {JSON.stringify(r.data)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
  }

  return (
    <>
      <PageHeader title="Settings" description="Configure once; the CRM runs the rest.">
        <Button asChild size="sm" variant="outline">
          <Link href="/integrations">
            <Plug /> Lead sources
          </Link>
        </Button>
        <Button asChild size="sm" variant="outline">
          <Link href="/automation">
            <Zap /> Automation
          </Link>
        </Button>
        <Button asChild size="sm" variant="outline">
          <Link href="/import">
            <Upload /> Import
          </Link>
        </Button>
      </PageHeader>
      <nav className="flex flex-wrap gap-2" aria-label="Settings sections">
        {TABS.map(([k, l]) => (
          <Button key={k} asChild size="sm" variant={tab === k ? "default" : "outline"}>
            <Link href={`/settings?tab=${k}`} aria-current={tab === k ? "page" : undefined}>
              {l}
            </Link>
          </Button>
        ))}
      </nav>
      <Card>
        <CardContent>{body}</CardContent>
      </Card>
    </>
  );
}
