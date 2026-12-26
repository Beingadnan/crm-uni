import Link from "next/link";
import { WhatsAppIcon } from "@/components/common/WhatsAppIcon";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { BookOpen, CalendarClock, ChevronLeft, GraduationCap, Mail, MapPin, Phone, School, UserRound } from "lucide-react";
import { HeatBadge, PersonAvatar, SourceChip, StagePill } from "@/components/common/visual";
import { TagsEditor } from "@/components/leads/TagsEditor";
import { CallLink } from "@/components/leads/CallLink";
import { PhoneText } from "@/components/leads/PhoneText";
import { NextStepCard } from "@/components/leads/NextStepCard";
import { isCalling, nextStage, phaseOf } from "@/lib/leadPhase";
import { EscalateDialog } from "@/components/leads/EscalateDialog";
import { TaskDialog } from "@/components/tasks/TaskDialog";
import { Composer } from "@/components/leads/Composer";
import { filledMessages } from "@/components/leads/LeadCard";
import { EditLeadDialog, ReassignForm } from "@/components/leads/ManageForms";
import { Timeline } from "@/components/leads/Timeline";
import { WhatsAppButton } from "@/components/leads/WhatsAppButton";
import { Button } from "@/components/ui/button";
import { activities, applications, appointments, courses, documentVersions, helpRequests, leadDocuments, leads, partnerPayouts, partners, payments, statuses, teamMembers } from "@/db/schema";
import { AdmissionCard } from "@/components/admissions/AdmissionCard";
import { LeadPartnerForm, PaymentForm } from "@/components/partners/PartnerForms";
import { rupees } from "@/lib/server/analytics";
import { fmtAgo, formatPhoneSafe } from "@/lib/format";
import { ActionError, getLeadFor, visibleOwners } from "@/lib/leadActions";
import { can } from "@/lib/permissions";
import { requireMember } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";
import { scoreLead, showsHeat } from "@/lib/score";
import { taskPeopleFor } from "@/lib/tasks";
import { HELP_STATUS_LABEL } from "@/lib/help";
import { workloadLabel, workloadOf } from "@/lib/members";
import { maskActivity, maskLead, redactActivity, redactLead, seesPhone, seesSource } from "@/lib/sourceAccess";
import { cn } from "@/lib/utils";

export const metadata = { title: "Student" };

function Prop({ icon: Icon, label, children }: { icon: typeof Phone; label: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className="grid grid-cols-[1.25rem_6.5rem_minmax(0,1fr)] items-start gap-2 py-1.5 text-sm">
      <Icon className="mt-0.5 size-4 text-muted-foreground" aria-hidden />
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Panel({ title, children, action, id }: { title: string; children: React.ReactNode; action?: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="scroll-mt-20 rounded-xl border bg-card p-4 shadow-card">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const PAY_LABEL = { application: "Application fee", initial: "Initial payment", final: "Final payment", re_registration: "Re-registration", other: "Other" } as const;

export default async function LeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ help?: string }> }) {
  const { id } = await params;
  const askHelp = (await searchParams).help === "1";
  const { me, db } = await requireMember();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const src = seesSource(me);
  const phoneOk = seesPhone(me);
  const raw = await getLeadFor(db, me, id).catch((e) => {
    if (e instanceof ActionError) notFound();
    throw e;
  });
  // Source and phone numbers are hidden on the server for people not allowed to see them.
  const lead = maskLead(redactLead(raw, src), phoneOk);
  const now = new Date();
  const [sts, acts, cfg] = await Promise.all([
    db.select().from(statuses).orderBy(asc(statuses.sort)),
    db.select().from(activities).where(eq(activities.leadId, lead.id)).orderBy(desc(activities.createdAt)).limit(300),
    getSettings(db),
  ]);
  const st = sts.find((s) => s.key === lead.statusKey)!;
  const peopleIds = [...new Set([lead.ownerId, ...acts.map((a) => a.actorId)].filter(Boolean) as string[])];
  const people = peopleIds.length ? await db.select().from(teamMembers).where(inArray(teamMembers.id, peopleIds)) : [];
  const who = Object.fromEntries(people.map((p) => [p.id, p.name]));
  const owner = people.find((p) => p.id === lead.ownerId);
  const edit = can(me, "leads.edit");
  const taskPeople = edit ? await taskPeopleFor(db, me) : [];
  const assign = can(me, "leads.assign");
  let team: { id: string; label: string }[] = [];
  if (assign) {
    const owners = await visibleOwners(db, me);
    const all = await db.select().from(teamMembers).where(and(eq(teamMembers.active, true), ne(teamMembers.role, "partner"))).orderBy(asc(teamMembers.name));
    const pool = all.filter((p) => p.id !== lead.ownerId && (owners === "all" || owners.includes(p.id)) && (p.receivesLeads || p.role !== "super_admin"));
    const load = await workloadOf(db, pool.map((p) => p.id));
    team = pool.map((p) => ({ id: p.id, label: workloadLabel(p.name, load.get(p.id)) }));
  }
  const [partner] = lead.partnerId ? await db.select().from(partners).where(eq(partners.id, lead.partnerId)) : [];
  const partnerOpts = can(me, "partners.view") && edit
    ? (await db.select({ id: partners.id, name: partners.name, company: partners.company }).from(partners).where(ne(partners.status, "inactive")).orderBy(asc(partners.name))).map((p) => ({ id: p.id, name: p.company || p.name }))
    : [];
  const showPartner = !!partner || partnerOpts.length > 0;
  const [payout] = partner ? await db.select().from(partnerPayouts).where(eq(partnerPayouts.leadId, lead.id)) : [];
  const [apps, docs, appts, catalogue] = await Promise.all([
    db.select().from(applications).where(eq(applications.leadId, lead.id)).orderBy(desc(applications.createdAt)),
    db.select().from(leadDocuments).where(eq(leadDocuments.leadId, lead.id)).orderBy(asc(leadDocuments.createdAt)),
    db.select({ a: appointments, owner: teamMembers.name }).from(appointments).leftJoin(teamMembers, eq(teamMembers.id, appointments.ownerId)).where(eq(appointments.leadId, lead.id)).orderBy(desc(appointments.startsAt)).limit(30),
    edit ? db.select().from(courses).where(eq(courses.active, true)).orderBy(asc(courses.university), asc(courses.name)) : Promise.resolve([]),
  ]);
  // Latest help request about this student, for the person who asked or their managers.
  const [help] = await db
    .select({ r: helpRequests })
    .from(helpRequests)
    .where(eq(helpRequests.leadId, lead.id))
    .orderBy(desc(helpRequests.createdAt))
    .limit(1);
  const showHelp = help && (help.r.requesterId === me.id || assign) && (help.r.status !== "resolved" || now.getTime() - (help.r.respondedAt?.getTime() ?? 0) < 3 * 86_400_000);
  // Same phone or email on another record: warn, never merge here.
  const dupWhere = [
    raw.phone ? sql`${leads.phone} = ${raw.phone} or ${leads.whatsapp} = ${raw.phone}` : null,
    raw.email ? sql`lower(${leads.email}) = lower(${raw.email})` : null,
  ].filter(Boolean);
  const [{ dups }] = dupWhere.length
    ? await db.select({ dups: sql<number>`count(*)::int` }).from(leads).where(and(ne(leads.id, lead.id), sql`(${sql.join(dupWhere as ReturnType<typeof sql>[], sql` or `)})`))
    : [{ dups: 0 }];
  const versions = docs.length ? await db.select().from(documentVersions).where(inArray(documentVersions.documentId, docs.map((d) => d.id))).orderBy(desc(documentVersions.replacedAt)) : [];
  const pays = await db.select().from(payments).where(eq(payments.leadId, lead.id)).orderBy(asc(payments.paidOn));
  const paid = pays.reduce((a, b) => a + b.amountPaise, 0);
  // The page follows the student's stage: chasing, counselling, applying, admitted, enrolled or closed.
  const phase = phaseOf(st, apps.length > 0, !!nextStage(sts, st)?.isApplied);
  const upcomingAppt = appts.map(({ a }) => a).filter((a) => a.status === "scheduled" && a.startsAt > now).sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime())[0]?.startsAt ?? null;
  const feesMatter = phase === "apply" || phase === "admitted" || phase === "enrolled";
  const calls = acts.filter((a) => a.type === "call").length;
  const tracking = Object.entries(lead.tracking);
  const answers = Object.entries(lead.answers);
  const back = can(me, "leads.view_all") || can(me, "leads.view_team") || can(me, "leads.view_branch") ? "/leads" : "/my-leads";

  const admission = (
    <AdmissionCard
              leadId={lead.id}
              canEdit={edit}
              storage={!!process.env.BLOB_READ_WRITE_TOKEN}
              admitted={st.isAdmitted}
      canConfirm={phase === "apply" || phase === "admitted"}
      suggest={{ course: lead.course, university: lead.university, intake: lead.intake }}
      defaultTab={phase === "apply" && docs.some((d) => d.status !== "verified") && apps.length ? "docs" : "apps"}
              feeTotal={lead.feeTotalPaise}
              intakes={cfg.intakes}
              campuses={cfg.campuses}
              people={edit && assign ? team : []}
              courses={catalogue.map((c) => ({ id: c.id, name: c.name, university: c.university, fee: c.feeTotalPaise ? rupees(c.feeTotalPaise) : null }))}
              apps={apps.map((a) => ({ ...a, admittedAt: a.admittedAt?.toISOString() ?? null }))}
              docs={docs.map((d) => ({ id: d.id, name: d.name, status: d.status, fileName: d.fileName, note: d.note, uploadedAt: d.uploadedAt?.toISOString() ?? null, versions: versions.filter((v) => v.documentId === d.id).map((v) => ({ id: v.id, fileName: v.fileName, replacedAt: v.replacedAt.toISOString() })) }))}
              appts={appts.map(({ a, owner }) => ({ id: a.id, kind: a.kind, startsAt: a.startsAt.toISOString(), durationMin: a.durationMin, status: a.status, owner: owner ?? "someone", note: a.note }))}
            />
  );

  return (
    <>
      <Link href={back} className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" /> Leads
      </Link>

      {/* On a phone: who they are, then the next step, then the rest of the details. */}
      <div className="grid gap-x-6 gap-y-4 lg:grid-cols-[340px_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <section className="rounded-xl border bg-card p-5 shadow-card">
            <div className="flex items-start gap-4">
              <PersonAvatar name={lead.name} size={60} />
              <div className="min-w-0 flex-1">
                <h1 className="text-xl">{lead.name}</h1>
                <p className="text-xs text-muted-foreground tabular">
                  Lead #{lead.ref}, enquired {fmtAgo(lead.createdAt, now)}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <StagePill stageKey={st.key} label={st.label} tone={st.tone} />
                  {lead.priority !== "medium" ? (
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", lead.priority === "urgent" ? "bg-destructive text-white" : lead.priority === "high" ? "bg-brand-soft" : "bg-muted text-muted-foreground")}>
                      {lead.priority === "urgent" ? "Urgent" : lead.priority === "high" ? "High priority" : "Low priority"}
                    </span>
                  ) : null}
                  {lead.enquiryCount > 1 ? <span className="rounded-full bg-muted px-2 py-0.5 text-xs">Enquired {lead.enquiryCount}×</span> : null}
                  {isCalling(phase) && showsHeat(lead, st) ? <HeatBadge {...scoreLead(lead, st, now)} /> : null}
                </div>
              </div>
            </div>
            <TagsEditor leadId={lead.id} tags={lead.tags} options={[...new Set([...cfg.tags, ...lead.tags])]} canEdit={edit} />
            <div className="mt-4 flex flex-wrap gap-2">
              {lead.phone ? (
                <Button asChild className="flex-1 bg-success text-white hover:bg-success/90">
                  <CallLink phone={lead.phone} leadId={lead.id} name={lead.name}>
                    <Phone /> Call
                  </CallLink>
                </Button>
              ) : null}
              {edit ? <WhatsAppButton leadId={lead.id} phone={lead.whatsapp ?? lead.phone} messages={filledMessages(cfg.messageTemplates, lead, me.name)} /> : null}
              {lead.email ? (
                <Button asChild variant="outline" size="icon" aria-label="Email">
                  <a href={`mailto:${lead.email}`}>
                    <Mail />
                  </a>
                </Button>
              ) : null}
            </div>
            {edit && !st.isClosed ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <EscalateDialog leadId={lead.id} name={lead.name} openOnLoad={askHelp} defaultKind={askHelp ? "Needs senior counselling" : undefined} />
                <TaskDialog leadId={lead.id} leadName={lead.name} people={taskPeople} meId={me.id} />
              </div>
            ) : null}
            {showHelp ? (
              <div className="mt-3 rounded-lg border border-info/30 bg-info/10 p-3 text-sm" role="status">
                <p>
                  <b>Help request</b> ({help.r.kind.toLowerCase()}): {HELP_STATUS_LABEL[help.r.status].toLowerCase()}
                  {help.r.urgent ? ", urgent" : ""}.{" "}
                  <Link href="/help" className="underline">
                    Open
                  </Link>
                </p>
                {help.r.response ? (
                  <p className="mt-1 whitespace-pre-wrap">{help.r.response}</p>
                ) : null}
              </div>
            ) : null}
            {dups > 0 ? (
              <p className="mt-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm" role="status">
                {dups === 1 ? "Another student record has" : `${dups} other records have`} the same phone or email.{" "}
                {can(me, "leads.delete") ? (
                  <Link href="/leads/duplicates" className="underline">
                    Review duplicates
                  </Link>
                ) : (
                  "Tell your team leader so they can check it."
                )}
              </p>
            ) : null}
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-5 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <NextStepCard
            phase={phase}
            lead={lead}
            stage={st}
            stages={sts}
            app={apps.find((a) => a.status === "accepted") ?? apps[0]}
            docs={docs}
            paid={paid}
            canEdit={edit}
            canPay={can(me, "payments.manage")}
            upcomingAppt={upcomingAppt}
            editDetails={<EditLeadDialog lead={lead} canPhone={phoneOk} intakes={cfg.intakes} campuses={cfg.campuses} customFields={cfg.customFields} />}
            tries={acts.filter((x) => x.type === "call" && x.outcome).map((x) => x.outcome as string).reverse()}
            history={acts
              .filter((x) => (x.type === "call" || x.type === "note") && x.body?.trim())
              .slice(0, 3)
              .map((x) => ({ at: x.createdAt, outcome: x.outcome, body: x.body as string, by: x.actorId ? who[x.actorId] ?? "Someone" : "System" }))}
            now={now}
          />

          {feesMatter ? admission : null}
          {edit ? (
            <Composer
              key={phase}
              leadId={lead.id}
              stages={sts}
              current={st}
              reasons={cfg.closeReasons}
              hasFollowUp={!!lead.nextFollowUpAt}
              calling={isCalling(phase)}
              defaultTab={phase === "admitted" || phase === "enrolled" || phase === "closed" ? "note" : "call"}
            />
          ) : null}
          {!feesMatter && (st.key === "counselling_completed" || apps.length || docs.length || appts.length) ? admission : null}

          <section className="rounded-xl border bg-card p-4 shadow-card sm:p-5" aria-labelledby="tl-h">
            <div className="mb-4 flex items-center justify-between">
              <h2 id="tl-h" className="text-base">
                Timeline
              </h2>
              <span className="text-xs text-muted-foreground">
                {calls} call{calls === 1 ? "" : "s"}, {acts.length} events
              </span>
            </div>
            <Timeline items={acts.map((x) => maskActivity(redactActivity(x, src), phoneOk)).map((a) => ({ ...a, createdAt: a.createdAt.toISOString(), actor: a.actorId ? who[a.actorId] ?? "Someone" : "System" }))} />
          </section>
        </div>
        <aside className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-2">

          <Panel title="Details" action={edit ? <EditLeadDialog lead={lead} canPhone={phoneOk} intakes={cfg.intakes} campuses={cfg.campuses} customFields={cfg.customFields} /> : null}>
            <dl>
              <Prop icon={Phone} label="Mobile">
                {lead.phone ? <PhoneText phone={lead.phone} leadId={lead.id} name={lead.name} /> : lead.phoneRaw}
              </Prop>
              <Prop icon={WhatsAppIcon} label="WhatsApp">
                {lead.whatsapp ? formatPhoneSafe(lead.whatsapp) : null}
              </Prop>
              <Prop icon={Mail} label="Email">
                {lead.email}
              </Prop>
              <Prop icon={MapPin} label="City">
                {[lead.city, lead.state].filter(Boolean).join(", ")}
              </Prop>
              <Prop icon={GraduationCap} label="Qualification">
                {lead.qualification}
              </Prop>
              <Prop icon={BookOpen} label="Course">
                {lead.course}
              </Prop>
              <Prop icon={School} label="University">
                {lead.university}
              </Prop>
              <Prop icon={CalendarClock} label="Wants to start">
                {lead.intake}
              </Prop>
              <Prop icon={UserRound} label="Counsellor">
                {owner ? (
                  <span className="inline-flex items-center gap-2">
                    <PersonAvatar name={owner.name} size={20} /> {owner.name}
                  </span>
                ) : (
                  <span className="text-warning">Not assigned</span>
                )}
              </Prop>
              <Prop icon={School} label="Campus">
                {lead.campus}
              </Prop>
              <Prop icon={UserRound} label={lead.parentRelation ? `${lead.parentRelation}` : "Parent"}>
                {lead.parentName || lead.parentPhone ? [lead.parentName, lead.parentPhone ? formatPhoneSafe(lead.parentPhone) : null].filter(Boolean).join(", ") : null}
              </Prop>
              {cfg.customFields.map((cf) => (
                <Prop key={cf.key} icon={BookOpen} label={cf.label}>
                  {lead.custom[cf.key]}
                </Prop>
              ))}
              {answers.map(([k, v]) => (
                <Prop key={k} icon={BookOpen} label={k.replace(/_/g, " ")}>
                  {v}
                </Prop>
              ))}
            </dl>
          </Panel>

          {src ? (
          <Panel title="Where they came from">
            <SourceChip source={lead.source} detail={lead.sourceDetail} className="mb-2 text-sm" />
            <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-sm">
              {[
                ["Campaign", lead.campaign],
                ["Ad set", lead.adSet],
                ["Ad", lead.adName],
                ["Form", lead.formName],
                ["Page", lead.page],
                ...tracking,
                ["Consent", lead.consent ? "Agreed to be contacted" : null],
              ]
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="min-w-0 break-words">{v}</dd>
                  </div>
                ))}
            </dl>
          </Panel>
          ) : null}

          {showPartner ? (
            <Panel title="Partner">
              {partner ? (
                <p className="mb-2 text-sm">
                  Brought by{" "}
                  {can(me, "partners.view") ? (
                    <Link href={`/partners/${partner.id}`} className="font-medium text-primary hover:underline">
                      {partner.company || partner.name}
                    </Link>
                  ) : (
                    <span className="font-medium">{partner.company || partner.name}</span>
                  )}
                  {payout ? <span className="text-muted-foreground">. Commission {rupees(payout.amountPaise)}, {payout.status}.</span> : null}
                </p>
              ) : null}
              {edit && can(me, "partners.view") ? <LeadPartnerForm leadId={lead.id} current={lead.partnerId} partners={partnerOpts} /> : null}
            </Panel>
          ) : null}

          {(can(me, "payments.manage") && feesMatter) || pays.length ? (
            <Panel title="Fees" id="fees">
              <p className="mb-3 text-sm">
                <span className="font-display text-lg font-bold tabular">{rupees(paid)}</span>
                <span className="text-muted-foreground"> paid{lead.feeTotalPaise ? ` of ${rupees(lead.feeTotalPaise)}` : ""}</span>
              </p>
              {lead.feeTotalPaise ? (
                <div className="mb-3 h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                  <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-500" style={{ width: `${Math.min(100, Math.round((paid / lead.feeTotalPaise) * 100))}%` }} />
                </div>
              ) : null}
              {pays.length ? (
                <ul className="mb-3 flex flex-col gap-1 text-sm">
                  {pays.map((x) => (
                    <li key={x.id} className="flex justify-between gap-2">
                      <span>
                        {PAY_LABEL[x.type]} <span className="text-muted-foreground">{x.paidOn}</span>
                      </span>
                      <span className="font-medium tabular">{rupees(x.amountPaise)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {can(me, "payments.manage") ? <PaymentForm leadId={lead.id} feeTotal={lead.feeTotalPaise} /> : null}
            </Panel>
          ) : null}

          {assign && team.length ? (
            <Panel title="Give to someone else">
              <ReassignForm leadIds={[lead.id]} people={team} />
            </Panel>
          ) : null}
        </aside>
      </div>
    </>
  );
}
