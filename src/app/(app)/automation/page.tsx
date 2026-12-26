import Link from "next/link";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import { AlertTriangle, CheckCircle2, Pencil, Plus, Zap } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/common/bits";
import { AutomationEditor } from "@/components/admin/AutomationEditor";
import { AutomationToggle } from "@/components/admin/AutomationToggle";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { automationRuns, automations, leads, sourceEnum, statuses, teamMembers } from "@/db/schema";
import { ACTION_LABEL, CONDITION_FIELDS, TRIGGER_LABEL } from "@/lib/automations";
import { fmtAgo, fmtWhen } from "@/lib/format";
import { requirePerm } from "@/lib/server/session";
import { SOURCE_LABEL } from "@/lib/sources";
import { cn } from "@/lib/utils";

export const metadata = { title: "Automation" };

const dur = (m = 0) => (m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? "" : "s"}` : m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} minutes`);

export default async function AutomationPage({ searchParams }: { searchParams: Promise<{ log?: string }> }) {
  const { db } = await requirePerm("settings.manage");
  const sp = await searchParams;
  const now = new Date();
  const [list, sts, team] = await Promise.all([
    db.select().from(automations).orderBy(desc(automations.enabled), asc(automations.createdAt)),
    db.select().from(statuses).where(eq(statuses.active, true)).orderBy(asc(statuses.sort)),
    db.select().from(teamMembers).where(and(eq(teamMembers.active, true), ne(teamMembers.role, "partner"))).orderBy(asc(teamMembers.name)),
  ]);
  const logFor = list.find((a) => a.id === sp.log);
  const runs = await db
    .select({ r: automationRuns, name: automations.name, lead: leads.name })
    .from(automationRuns)
    .innerJoin(automations, eq(automations.id, automationRuns.automationId))
    .leftJoin(leads, eq(leads.id, automationRuns.leadId))
    .where(logFor ? eq(automationRuns.automationId, logFor.id) : ne(automationRuns.detail, "running"))
    .orderBy(desc(automationRuns.createdAt))
    .limit(100);
  const stages = sts.map((s) => ({ value: s.key, label: s.label }));
  const stageLabel = new Map(sts.map((s) => [s.key, s.label]));
  const people = team.map((t) => ({ value: t.id, label: t.name }));
  const sources = sourceEnum.enumValues.map((s) => ({ value: s, label: SOURCE_LABEL[s] }));
  const describe = (a: (typeof list)[number]) => {
    const when =
      a.trigger === "stage_changed"
        ? `A lead moves to ${stageLabel.get(a.triggerConfig.stageKey ?? "") ?? "a stage"}`
        : a.trigger === "lead_untouched"
          ? `A new lead isn't called for ${dur(a.triggerConfig.minutes)}`
          : a.trigger === "follow_up_overdue"
            ? `A follow-up is ${dur(a.triggerConfig.minutes)} overdue`
            : TRIGGER_LABEL[a.trigger];
    const ifs = a.conditions.map((c) => `${CONDITION_FIELDS[c.field]} ${c.op === "not_in" ? "is not" : "is"} ${c.values.join(" or ")}`);
    return { when, ifs, then: a.actions.map((x) => ACTION_LABEL[x.type]) };
  };

  return (
    <>
      <PageHeader title="Automation" description="When something happens, if the lead matches, the CRM does it for you. Every run is logged, and admins are told when one fails.">
        <AutomationEditor
          stages={stages}
          people={people}
          sources={sources}
          trigger={
            <Button size="sm" className="bg-brand text-brand-foreground hover:bg-brand/90">
              <Plus /> New automation
            </Button>
          }
        />
      </PageHeader>

      {list.length ? (
        <div className="grid gap-3 lg:grid-cols-2">
          {list.map((a) => {
            const d = describe(a);
            return (
              <section key={a.id} className={cn("flex flex-col gap-3 rounded-2xl border bg-card p-4 shadow-card", !a.enabled && "opacity-70")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span style={{ "--h": a.enabled ? 282 : 260 } as React.CSSProperties} className="hue-chip grid size-9 shrink-0 place-items-center rounded-xl">
                      <Zap className="size-4" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-base">{a.name}</h2>
                      <p className="text-xs text-muted-foreground">
                        {a.runs} runs{a.failures ? `, ${a.failures} failed` : ""}
                        {a.lastRunAt ? `, last ${fmtAgo(a.lastRunAt, now)}` : ", not run yet"}
                      </p>
                    </div>
                  </div>
                  <AutomationToggle id={a.id} enabled={a.enabled} name={a.name} />
                </div>
                <ol className="flex flex-col gap-1.5 text-sm">
                  <li>
                    <b className="text-primary">When</b> {d.when.charAt(0).toLowerCase() + d.when.slice(1)}
                  </li>
                  {d.ifs.length ? (
                    <li>
                      <b className="text-info">If</b> {d.ifs.join(" and ")}
                    </li>
                  ) : null}
                  <li>
                    <b className="text-success">Then</b> {d.then.join(", then ").toLowerCase()}
                  </li>
                </ol>
                {a.lastError && a.enabled ? (
                  <p className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-destructive">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> Last failure: {a.lastError}
                  </p>
                ) : null}
                <div className="flex gap-2">
                  <AutomationEditor
                    initial={{ id: a.id, name: a.name, enabled: a.enabled, trigger: a.trigger, triggerConfig: a.triggerConfig, conditions: a.conditions, actions: a.actions }}
                    stages={stages}
                    people={people}
                    sources={sources}
                    trigger={
                      <Button size="sm" variant="outline">
                        <Pencil /> Edit
                      </Button>
                    }
                  />
                  <Button asChild size="sm" variant="ghost">
                    <Link href={`/automation?log=${a.id}#log`}>Run history</Link>
                  </Button>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <EmptyState title="No automations yet" icon={Zap}>
          Start with one: when a lead moves to Admitted, notify finance.
        </EmptyState>
      )}

      <section id="log" className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-base">{logFor ? `Run history: ${logFor.name}` : "Recent runs"}</h2>
          {logFor ? (
            <Button asChild size="sm" variant="ghost">
              <Link href="/automation#log">Show all</Link>
            </Button>
          ) : null}
        </div>
        {runs.length ? (
          <div className="overflow-x-auto rounded-2xl border bg-card shadow-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Automation</TableHead>
                  <TableHead>Student</TableHead>
                  <TableHead>Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map(({ r, name, lead }) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-sm whitespace-nowrap">{fmtWhen(r.createdAt, now)}</TableCell>
                    <TableCell className="text-sm">{name}</TableCell>
                    <TableCell className="text-sm">{r.leadId && lead ? <Link href={`/leads/${r.leadId}`} className="hover:underline">{lead}</Link> : "–"}</TableCell>
                    <TableCell className="text-sm">
                      <span className={cn("inline-flex items-center gap-1.5", r.status === "failed" ? "text-destructive" : r.status === "skipped" ? "text-muted-foreground" : "text-success")}>
                        {r.status === "failed" ? <AlertTriangle className="size-4" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
                        {r.status === "ok" ? "Done" : r.status === "failed" ? "Failed" : "Skipped"}
                      </span>
                      {r.detail ? <span className="ml-2 text-muted-foreground">{r.detail}</span> : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing has run yet.</p>
        )}
      </section>
    </>
  );
}
