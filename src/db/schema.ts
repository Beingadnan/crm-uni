import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const ROLES = [
  "super_admin",
  "admin",
  "director",
  "branch_manager",
  "team_leader",
  "counsellor",
  "admissions_officer",
  "marketing_manager",
  "finance",
  "partner",
] as const;
export const roleEnum = pgEnum("role", ROLES);

export const sourceEnum = pgEnum("lead_source", [
  "meta",
  "google_ads",
  "google_lead_form",
  "website",
  "landing_page",
  "whatsapp",
  "phone",
  "walk_in",
  "portal",
  "referral",
  "partner",
  "import",
  "manual",
  "other",
]);

export const activityEnum = pgEnum("activity_type", [
  "created",
  "assigned",
  "reassigned",
  "call",
  "whatsapp",
  "note",
  "status_change",
  "follow_up_set",
  "follow_up_done",
  "re_enquiry",
  "edited",
  "sla_breach",
  "merged",
  "appointment",
  "application",
  "document",
  "payment",
  "automation",
  "campaign",
]);

export const outcomeEnum = pgEnum("call_outcome", [
  "not_answered",
  "busy",
  "switched_off",
  "wrong_number",
  "junk",
  "spoke",
]);

export const priorityEnum = pgEnum("priority", ["urgent", "high", "medium", "low"]);

export const notificationEnum = pgEnum("notification_type", [
  "assigned",
  "reassigned",
  "re_enquiry",
  "sla_breach",
  "unassigned",
  "follow_up_due",
  "stage_alert",
  "overdue",
  "automation",
  "application",
  "document",
  "payment",
  "appointment",
  "idle",
  "daily_summary",
  "escalation",
  "announcement",
  "task",
]);

export const taskStatusEnum = pgEnum("task_status", ["open", "in_progress", "done", "cancelled", "waiting", "blocked"]);
export const partnerRequestStatusEnum = pgEnum("partner_request_status", ["submitted", "under_review", "responded", "resolved"]);
export const partnerPaymentStatusEnum = pgEnum("partner_payment_status", ["paid", "failed", "cancelled"]);
export const helpStatusEnum = pgEnum("help_status", ["pending", "acknowledged", "in_progress", "resolved"]);

export const availabilityEnum = pgEnum("availability", ["available", "break", "meeting"]);

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const partnerStatusEnum = pgEnum("partner_status", ["prospect", "agreement_sent", "active", "inactive"]);
export const commissionTypeEnum = pgEnum("commission_type", ["flat", "percent"]);
export const paymentTypeEnum = pgEnum("payment_type", ["application", "initial", "final", "re_registration", "other"]);
export const payoutStatusEnum = pgEnum("payout_status", ["pending", "approved", "paid", "cancelled", "on_hold", "rejected"]);
export const appointmentStatusEnum = pgEnum("appointment_status", ["scheduled", "done", "cancelled", "no_show"]);
export const applicationStatusEnum = pgEnum("application_status", ["draft", "submitted", "under_review", "accepted", "rejected", "withdrawn", "ready", "info_requested", "on_hold"]);
export const documentStatusEnum = pgEnum("document_status", ["pending", "received", "verified", "rejected"]);

/** Admission partners (agents and centres) who bring their own students. */
export const partners = pgTable(
  "partners",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: serial("code").notNull(),
    name: text("name").notNull(),
    company: text("company"),
    email: text("email"),
    phone: text("phone"),
    city: text("city"),
    kind: text("kind"),
    status: partnerStatusEnum("status").notNull().default("prospect"),
    commissionType: commissionTypeEnum("commission_type").notNull().default("flat"),
    /** Paise for flat, basis points (1% = 100) for percent. */
    commissionValue: integer("commission_value").notNull().default(0),
    managerId: uuid("manager_id"),
    joinedAt: date("joined_at", { mode: "string" }),
    notes: text("notes"),
    source: text("source").notNull().default("manual"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("partners_code_uq").on(t.code), index("partners_status_idx").on(t.status)],
);

/** A team: a group of counsellors with a leader, in a branch. */
export const teams = pgTable("teams", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  branch: text("branch"),
  leaderId: uuid("leader_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** What each role may do. Editable by admins in Settings. */
export const rolePermissions = pgTable("role_permissions", {
  role: roleEnum("role").primaryKey(),
  permissions: text("permissions").array().notNull().default(sql`'{}'::text[]`),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** Everyone who signs in. Sign-in is invite-only: an email must be here and active. */
export const teamMembers = pgTable(
  "team_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authUserId: text("auth_user_id"),
    email: text("email").notNull(),
    name: text("name").notNull(),
    phone: text("phone"),
    role: roleEnum("role").notNull().default("counsellor"),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    /** For partner logins: the partner whose students they see. */
    partnerId: uuid("partner_id").references(() => partners.id, { onDelete: "set null" }),
    /** For branch managers: the branch they run. Others take their team's branch. */
    branch: text("branch"),
    active: boolean("active").notNull().default(true),
    /** Gets new leads from auto-distribution. */
    receivesLeads: boolean("receives_leads").notNull().default(true),
    onLeaveUntil: date("on_leave_until", { mode: "string" }),
    dailyCap: smallint("daily_cap").notNull().default(40),
    languages: text("languages").array().notNull().default(sql`'{}'::text[]`),
    /** HH:MM in India time. */
    workStart: text("work_start").notNull().default("10:00"),
    workEnd: text("work_end").notNull().default("18:00"),
    /** 0 = Sunday … 6 = Saturday. */
    workDays: smallint("work_days").array().notNull().default(sql`'{1,2,3,4,5,6}'::smallint[]`),
    lastAssignedAt: ts("last_assigned_at"),
    /** Weighted sharing: a weight of 2 gets twice the leads of a weight of 1. */
    weight: smallint("weight").notNull().default(1),
    /** Most open (not closed) leads they may hold; 0 = no limit. */
    maxOpen: smallint("max_open").notNull().default(0),
    /** Notification types this person chose not to get. */
    notifyMute: text("notify_mute").array().notNull().default(sql`'{}'::text[]`),
    /** Set when the owner deletes the employee; the row stays so history keeps their name. */
    deletedAt: ts("deleted_at"),
    /** What they said they're doing: on a break or in a meeting is not idle. */
    availability: availabilityEnum("availability").notNull().default("available"),
    availabilitySince: ts("availability_since"),
    /**
     * When they last signed in. Counts for today's shift only: once their shift end passes they are
     * signed out and get no new leads until they sign in again (see lib/presence.ts).
     */
    signedInAt: ts("signed_in_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("team_members_email_uq").on(sql`lower(${t.email})`),
    uniqueIndex("team_members_auth_uq").on(t.authUserId),
  ],
);

/** Admission stages (the pipeline) and outcomes. Editable by admins. */
export const statuses = pgTable("statuses", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  sort: smallint("sort").notNull(),
  /** pipeline = a Kanban column; outcome = a way the lead can end. */
  kind: text("kind").notNull().default("pipeline"),
  active: boolean("active").notNull().default(true),
  isContacted: boolean("is_contacted").notNull().default(false),
  isQualified: boolean("is_qualified").notNull().default(false),
  isApplied: boolean("is_applied").notNull().default(false),
  isAdmitted: boolean("is_admitted").notNull().default(false),
  isEnrolled: boolean("is_enrolled").notNull().default(false),
  isJunk: boolean("is_junk").notNull().default(false),
  /** Closed leads leave the follow-up queue. */
  isClosed: boolean("is_closed").notNull().default(false),
  /** Picking this status asks for a follow-up date. */
  needsFollowUp: boolean("needs_follow_up").notNull().default(false),
  tone: text("tone").notNull().default("neutral"),
  /** The suggested next step shown to the counsellor at this stage. */
  nextAction: text("next_action"),
  /** Other names this stage had (old sheet labels), so imports still match. */
  aliases: text("aliases").array().notNull().default(sql`'{}'::text[]`),
  /** Lead fields that must be filled before a lead can enter this stage. */
  requiredFields: text("required_fields").array().notNull().default(sql`'{}'::text[]`),
  /** Stages a lead may come from; empty = any stage. */
  allowedFrom: text("allowed_from").array().notNull().default(sql`'{}'::text[]`),
  /** A person moving a lead here must say why (from the list in Settings). */
  needsReason: boolean("needs_reason").notNull().default(false),
});

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ref: serial("ref").notNull(),
    name: text("name").notNull(),
    /** 10-digit Indian mobile, no +91. Null when the lead gave none. */
    phone: text("phone"),
    phoneRaw: text("phone_raw"),
    /** Only when different from the mobile. */
    whatsapp: text("whatsapp"),
    email: text("email"),
    city: text("city"),
    state: text("state"),
    course: text("course"),
    university: text("university"),
    language: text("language"),
    qualification: text("qualification"),
    /** Admission session they want, e.g. "July 2027". */
    intake: text("intake"),
    source: sourceEnum("source").notNull(),
    /** Portal name, referrer, or whatever "other" means for this lead. */
    sourceDetail: text("source_detail"),
    campaign: text("campaign"),
    adSet: text("ad_set"),
    adName: text("ad_name"),
    formName: text("form_name"),
    page: text("page"),
    externalId: text("external_id"),
    tracking: jsonb("tracking").$type<Record<string, string>>().notNull().default({}),
    answers: jsonb("answers").$type<Record<string, string>>().notNull().default({}),
    statusKey: text("status_key")
      .notNull()
      .default("new_enquiry")
      .references(() => statuses.key),
    ownerId: uuid("owner_id").references(() => teamMembers.id),
    /** The admission partner who brought this student. */
    partnerId: uuid("partner_id").references(() => partners.id, { onDelete: "set null" }),
    /** Total course fee agreed, in paise (for fee tracking and percent commission). */
    feeTotalPaise: integer("fee_total_paise"),
    campus: text("campus"),
    parentName: text("parent_name"),
    parentPhone: text("parent_phone"),
    parentRelation: text("parent_relation"),
    /** Why the lead was closed (Not interested, Lost…), from the list in Settings. */
    closeReason: text("close_reason"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    /** Times the follow-up was moved without a call in between; a call resets it. */
    pushCount: smallint("push_count").notNull().default(0),
    /** 0 to 100, recalculated from engagement; Hot 50+, Warm 25+, else Cold. */
    score: smallint("score").notNull().default(0),
    /** Answers to the custom fields admins define in Settings. */
    custom: jsonb("custom").$type<Record<string, string>>().notNull().default({}),
    assignedAt: ts("assigned_at"),
    firstContactedAt: ts("first_contacted_at"),
    lastActivityAt: ts("last_activity_at"),
    nextFollowUpAt: ts("next_follow_up_at"),
    attempts: smallint("attempts").notNull().default(0),
    /** First-call clock for the current owner: the call must be logged by this time or the lead moves on. */
    callDeadlineAt: ts("call_deadline_at"),
    /** When the current owner logged their first call (reset on every new owner). */
    firstCallAt: ts("first_call_at"),
    /** Last real work on the lead (a call with a new result or remark, a stage change, an appointment, an application). */
    lastWorkAt: ts("last_work_at"),
    /** When the lead last moved on its own for lack of work. */
    autoTransferredAt: ts("auto_transferred_at"),
    priority: priorityEnum("priority").notNull().default("medium"),
    /** Student agreed to be contacted (website consent box or form terms). */
    consent: boolean("consent").notNull().default(false),
    stageChangedAt: ts("stage_changed_at"),
    enquiryCount: smallint("enquiry_count").notNull().default(1),
    lastEnquiryAt: ts("last_enquiry_at").notNull().defaultNow(),
    slaAlertedAt: ts("sla_alerted_at"),
    /** The follow-up time the owner was last reminded about, so each follow-up reminds once. */
    followUpNotifiedFor: ts("follow_up_notified_for"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("leads_ref_uq").on(t.ref),
    uniqueIndex("leads_phone_uq").on(t.phone).where(sql`${t.phone} is not null`),
    index("leads_email_idx").on(sql`lower(${t.email})`),
    index("leads_owner_follow_idx").on(t.ownerId, t.nextFollowUpAt),
    index("leads_status_idx").on(t.statusKey),
    index("leads_created_idx").on(t.createdAt),
    index("leads_assigned_idx").on(t.ownerId, t.assignedAt),
    index("leads_campaign_idx").on(t.campaign),
    index("leads_partner_idx").on(t.partnerId),
    index("leads_score_idx").on(t.score),
    index("leads_tags_idx").using("gin", t.tags),
    index("leads_call_deadline_idx").on(t.callDeadlineAt).where(sql`${t.firstCallAt} is null and ${t.ownerId} is not null`),
    index("leads_work_idx").on(t.ownerId, t.lastWorkAt),
  ],
);

export const activities = pgTable(
  "activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    /** Null = done by the system. */
    actorId: uuid("actor_id").references(() => teamMembers.id),
    type: activityEnum("type").notNull(),
    outcome: outcomeEnum("outcome"),
    body: text("body"),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("activities_lead_idx").on(t.leadId, t.createdAt)],
);

/** Ordered rules: the first active rule a lead matches picks the pool it is shared among. */
export const routingRules = pgTable("routing_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  priority: integer("priority").notNull().default(100),
  active: boolean("active").notNull().default(true),
  match: jsonb("match")
    .$type<{
      source?: string[];
      university?: string[];
      course?: string[];
      language?: string[];
      state?: string[];
      city?: string[];
      campaign?: string[];
      priority?: string[];
    }>()
    .notNull()
    .default({}),
  memberIds: uuid("member_ids").array().notNull().default(sql`'{}'::uuid[]`),
  /** Whole teams can receive a rule's leads, as well as named people. */
  teamIds: uuid("team_ids").array().notNull().default(sql`'{}'::uuid[]`),
  /** Or everyone in a branch. */
  branch: text("branch"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Course catalogue: what we offer, at which university, and its fee structure. */
export const courses = pgTable(
  "courses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    university: text("university").notNull(),
    department: text("department"),
    level: text("level"),
    campus: text("campus"),
    durationMonths: smallint("duration_months"),
    /** Total fee as published by the university, in paise. Only enter official figures. */
    feeTotalPaise: integer("fee_total_paise"),
    installments: jsonb("installments").$type<{ label: string; amountPaise: number }[]>().notNull().default([]),
    feeNote: text("fee_note"),
    /** Documents this course needs; empty = the standard list in Settings. */
    documents: text("documents").array().notNull().default(sql`'{}'::text[]`),
    active: boolean("active").notNull().default(true),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("courses_uni_name_uq").on(sql`lower(${t.university})`, sql`lower(${t.name})`)],
);

/** A student's application to a university course. A student can have more than one. */
export const applications = pgTable(
  "applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    courseId: uuid("course_id").references(() => courses.id, { onDelete: "set null" }),
    university: text("university").notNull(),
    course: text("course").notNull(),
    intake: text("intake"),
    campus: text("campus"),
    /** The university's application number. */
    appNo: text("app_no"),
    ref: serial("ref").notNull(),
    deadline: date("deadline", { mode: "string" }),
    feePaise: integer("fee_paise"),
    nextAction: text("next_action"),
    offerType: text("offer_type"),
    offerDeadline: date("offer_deadline", { mode: "string" }),
    /** What the student decided about the offer: reviewing, accepted, declined. */
    studentDecision: text("student_decision"),
    /** Which deadline reminder went out last ("7", "3", "1", "0"), so each goes once. */
    deadlineAlerted: text("deadline_alerted"),
    status: applicationStatusEnum("status").notNull().default("draft"),
    submittedAt: ts("submitted_at"),
    decidedAt: ts("decided_at"),
    /** Filled at admission confirmation. */
    enrollmentNo: text("enrollment_no"),
    admittedAt: ts("admitted_at"),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => teamMembers.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("applications_lead_idx").on(t.leadId), index("applications_status_idx").on(t.status)],
);

/** The document checklist for a student, with the uploaded file if there is one. */
export const leadDocuments = pgTable(
  "lead_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    status: documentStatusEnum("status").notNull().default("pending"),
    /** Private Vercel Blob path; files are only served through the CRM after a permission check. */
    blobPath: text("blob_path"),
    fileName: text("file_name"),
    mime: text("mime"),
    size: integer("size"),
    note: text("note"),
    uploadedBy: uuid("uploaded_by").references(() => teamMembers.id),
    uploadedAt: ts("uploaded_at"),
    verifiedBy: uuid("verified_by").references(() => teamMembers.id),
    verifiedAt: ts("verified_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("lead_documents_uq").on(t.leadId, sql`lower(${t.name})`)],
);

/** Earlier files of a document, kept when a new one replaces it. */
export const documentVersions = pgTable(
  "document_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => leadDocuments.id, { onDelete: "cascade" }),
    blobPath: text("blob_path").notNull(),
    fileName: text("file_name"),
    mime: text("mime"),
    size: integer("size"),
    status: documentStatusEnum("status"),
    note: text("note"),
    uploadedBy: uuid("uploaded_by").references(() => teamMembers.id),
    uploadedAt: ts("uploaded_at"),
    replacedAt: ts("replaced_at").notNull().defaultNow(),
  },
  (t) => [index("document_versions_doc_idx").on(t.documentId)],
);

/** Counselling sessions, calls and visits booked at a time: what the Calendar shows besides follow-ups. */
export const appointments = pgTable(
  "appointments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => teamMembers.id),
    kind: text("kind").notNull().default("counselling"),
    startsAt: ts("starts_at").notNull(),
    durationMin: smallint("duration_min").notNull().default(30),
    note: text("note"),
    status: appointmentStatusEnum("status").notNull().default("scheduled"),
    remindedAt: ts("reminded_at"),
    createdBy: uuid("created_by").references(() => teamMembers.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("appointments_owner_idx").on(t.ownerId, t.startsAt), index("appointments_lead_idx").on(t.leadId)],
);

export type AutomationTrigger = "lead_created" | "lead_assigned" | "stage_changed" | "lead_untouched" | "follow_up_overdue" | "payment_recorded" | "documents_complete" | "application_submitted";
export type AutomationCondition = { field: "source" | "course" | "university" | "state" | "city" | "campaign" | "priority" | "stage" | "has_partner"; op: "in" | "not_in" | "is"; values: string[] };
export type AutomationAction =
  | { type: "notify"; to: "owner" | "supervisors" | "finance" | "admins" | "admissions" | "member"; memberId?: string; message: string }
  | { type: "follow_up"; inHours: number; note?: string }
  | { type: "set_priority"; priority: "urgent" | "high" | "medium" | "low" }
  | { type: "change_stage"; stageKey: string }
  | { type: "reassign"; memberId?: string }
  | { type: "add_note"; text: string }
  | { type: "create_checklist" }
  | { type: "book_appointment"; inHours: number; kind: string };

/** "When this happens, if this is true, then do these." */
export const automations = pgTable("automations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  trigger: text("trigger").$type<AutomationTrigger>().notNull(),
  /** stage_changed: { stageKey }; lead_untouched / follow_up_overdue: { minutes }. */
  triggerConfig: jsonb("trigger_config").$type<{ stageKey?: string; minutes?: number }>().notNull().default({}),
  conditions: jsonb("conditions").$type<AutomationCondition[]>().notNull().default([]),
  actions: jsonb("actions").$type<AutomationAction[]>().notNull().default([]),
  runs: integer("runs").notNull().default(0),
  failures: integer("failures").notNull().default(0),
  lastRunAt: ts("last_run_at"),
  lastError: text("last_error"),
  createdBy: uuid("created_by").references(() => teamMembers.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const automationRuns = pgTable(
  "automation_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    automationId: uuid("automation_id")
      .notNull()
      .references(() => automations.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    status: text("status").$type<"ok" | "failed" | "skipped">().notNull(),
    detail: text("detail"),
    /** Timed triggers fire once per situation (e.g. once per overdue follow-up time). */
    dedupeKey: text("dedupe_key"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("automation_runs_auto_idx").on(t.automationId, t.createdAt),
    uniqueIndex("automation_runs_dedupe_uq").on(t.automationId, t.leadId, t.dedupeKey).where(sql`${t.dedupeKey} is not null`),
  ],
);

/** Work given to someone (by a manager, themselves or an automation), optionally about one student. */
export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ref: serial("ref").notNull(),
    title: text("title").notNull(),
    note: text("note"),
    category: text("category"),
    /** Why it is blocked or what it is waiting for. */
    blocker: text("blocker"),
    /** daily | weekly | monthly: when done, the next one is made. */
    recurrence: text("recurrence"),
    seriesId: uuid("series_id"),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    assigneeId: uuid("assignee_id")
      .notNull()
      .references(() => teamMembers.id),
    createdBy: uuid("created_by").references(() => teamMembers.id),
    priority: priorityEnum("priority").notNull().default("medium"),
    status: taskStatusEnum("status").notNull().default("open"),
    dueAt: ts("due_at").notNull(),
    remindedAt: ts("reminded_at"),
    /** When an overdue task was flagged to the giver or team leader (once). */
    escalatedAt: ts("escalated_at"),
    doneAt: ts("done_at"),
    doneBy: uuid("done_by").references(() => teamMembers.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("tasks_assignee_idx").on(t.assigneeId, t.status, t.dueAt), index("tasks_lead_idx").on(t.leadId), uniqueIndex("tasks_series_uq").on(t.seriesId, t.dueAt)],
);
export type Task = typeof tasks.$inferSelect;

export const taskComments = pgTable(
  "task_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => teamMembers.id),
    body: text("body").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("task_comments_task_idx").on(t.taskId, t.createdAt)],
);

/** A counsellor asking their team leader for help with a student. */
export const helpRequests = pgTable(
  "help_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    requesterId: uuid("requester_id")
      .notNull()
      .references(() => teamMembers.id),
    kind: text("kind").notNull(),
    urgent: boolean("urgent").notNull().default(false),
    note: text("note").notNull(),
    status: helpStatusEnum("status").notNull().default("pending"),
    response: text("response"),
    respondedBy: uuid("responded_by").references(() => teamMembers.id),
    respondedAt: ts("responded_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("help_requester_idx").on(t.requesterId, t.createdAt), index("help_status_idx").on(t.status, t.createdAt)],
);
export type HelpRequest = typeof helpRequests.$inferSelect;

/** Breaks and meetings, so time away is counted and not flagged as idle. */
export const availabilityLog = pgTable(
  "availability_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => teamMembers.id, { onDelete: "cascade" }),
    status: availabilityEnum("status").notNull(),
    startedAt: ts("started_at").notNull(),
    endedAt: ts("ended_at"),
  },
  (t) => [index("availability_log_member_idx").on(t.memberId, t.startedAt)],
);

/** Monthly goals per person: what they should achieve, shown against what they did. */
export const targets = pgTable(
  "targets",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => teamMembers.id, { onDelete: "cascade" }),
    /** YYYY-MM, India time. */
    month: text("month").notNull(),
    admissions: smallint("admissions").notNull().default(0),
    calls: integer("calls").notNull().default(0),
    /** Calls a day they aim for. */
    dailyCalls: smallint("daily_calls").notNull().default(0),
    dailyFollowUps: smallint("daily_follow_ups").notNull().default(0),
    applications: smallint("applications").notNull().default(0),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("targets_uq").on(t.memberId, t.month)],
);

/** Pairs an admin marked as "not the same student", so they stop showing as possible duplicates. */
export const duplicateDismissals = pgTable(
  "duplicate_dismissals",
  {
    aId: uuid("a_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    bId: uuid("b_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    by: uuid("by").references(() => teamMembers.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("duplicate_dismissals_uq").on(t.aId, t.bId)],
);

/** Fees the student paid (recorded by finance or admins). */
export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    type: paymentTypeEnum("type").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    reference: text("reference"),
    notes: text("notes"),
    recordedBy: uuid("recorded_by").references(() => teamMembers.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("payments_lead_idx").on(t.leadId)],
);

/** Commission owed to a partner for an admitted student. */
export const partnerPayouts = pgTable(
  "partner_payouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    amountPaise: integer("amount_paise").notNull(),
    status: payoutStatusEnum("status").notNull().default("pending"),
    /** The amount first worked out; amountPaise is what was approved. */
    calculatedPaise: integer("calculated_paise"),
    approvedAt: ts("approved_at"),
    approvedBy: uuid("approved_by").references(() => teamMembers.id),
    /** Why the amount was changed, held or rejected. */
    reason: text("reason"),
    reference: text("reference"),
    paidOn: date("paid_on", { mode: "string" }),
    note: text("note"),
    updatedBy: uuid("updated_by").references(() => teamMembers.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("payouts_partner_idx").on(t.partnerId), uniqueIndex("payouts_lead_uq").on(t.leadId)],
);

/** Money actually sent to a partner against a commission; several can make up one commission. */
export const partnerPayments = pgTable(
  "partner_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ref: serial("ref").notNull(),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "cascade" }),
    payoutId: uuid("payout_id")
      .notNull()
      .references(() => partnerPayouts.id, { onDelete: "cascade" }),
    amountPaise: integer("amount_paise").notNull(),
    status: partnerPaymentStatusEnum("status").notNull().default("paid"),
    method: text("method"),
    reference: text("reference"),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    note: text("note"),
    createdBy: uuid("created_by").references(() => teamMembers.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("partner_payments_partner_idx").on(t.partnerId), index("partner_payments_payout_idx").on(t.payoutId)],
);

/** A partner's question or dispute about a student or a commission. */
export const partnerRequests = pgTable(
  "partner_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ref: serial("ref").notNull(),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    note: text("note").notNull(),
    status: partnerRequestStatusEnum("status").notNull().default("submitted"),
    response: text("response"),
    respondedBy: uuid("responded_by").references(() => teamMembers.id),
    respondedAt: ts("responded_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("partner_requests_partner_idx").on(t.partnerId, t.createdAt)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => teamMembers.id, { onDelete: "cascade" }),
    type: notificationEnum("type").notNull(),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body"),
    readAt: ts("read_at"),
    /** The announcement (or other record) this note is about, for read receipts. */
    refId: uuid("ref_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("notifications_member_idx").on(t.memberId, t.readAt, t.createdAt), index("notifications_ref_idx").on(t.refId)],
);

export const announcements = pgTable("announcements", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  body: text("body"),
  /** normal | important | urgent */
  priority: text("priority").notNull().default("normal"),
  /** Null means everyone. */
  teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").references(() => teamMembers.id),
  expiresAt: ts("expires_at"),
  archivedAt: ts("archived_at"),
  recipients: integer("recipients").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at"),
});

/** Ad spend by day and campaign, imported from Meta / Google Ads exports. Used for cost per lead and per admission. */
export const adSpend = pgTable(
  "ad_spend",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    day: date("day", { mode: "string" }).notNull(),
    source: sourceEnum("source").notNull(),
    campaign: text("campaign").notNull().default(""),
    adSet: text("ad_set").notNull().default(""),
    adName: text("ad_name").notNull().default(""),
    /** In paise, so sums are exact. */
    amountPaise: integer("amount_paise").notNull(),
    importedAt: ts("imported_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ad_spend_uq").on(t.day, t.source, t.campaign, t.adSet, t.adName)],
);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const imports = pgTable("imports", {
  id: uuid("id").primaryKey().defaultRandom(),
  byId: uuid("by_id").references(() => teamMembers.id),
  filename: text("filename").notNull(),
  total: integer("total").notNull().default(0),
  created: integer("created").notNull().default(0),
  repeats: integer("repeats").notNull().default(0),
  failed: integer("failed").notNull().default(0),
  errors: jsonb("errors").$type<{ row: number; error: string }[]>().notNull().default([]),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** One row per delivery from a webhook, so a retried delivery never makes a second lead. */
export const intakeEvents = pgTable(
  "intake_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    result: text("result").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("intake_events_key_uq").on(t.source, t.idempotencyKey)],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => teamMembers.id),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("audit_created_idx").on(t.createdAt)],
);

/* ---------- Outreach: templates, campaigns, opt-outs ---------- */

export const channelEnum = pgEnum("message_channel", ["email", "whatsapp", "sms", "voice"]);
export const templateStatusEnum = pgEnum("template_status", ["draft", "approved", "archived"]);
export const campaignStatusEnum = pgEnum("campaign_status", ["draft", "scheduled", "sending", "paused", "done", "cancelled"]);
export const messageStatusEnum = pgEnum("message_status", ["queued", "sent", "delivered", "opened", "clicked", "replied", "failed", "skipped"]);

/** A message the team writes once and sends in campaigns. Only approved templates can be sent. */
export const messageTemplates = pgTable(
  "message_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    channel: channelEnum("channel").notNull(),
    name: text("name").notNull(),
    /** Email subject line; unused for other channels. */
    subject: text("subject"),
    body: text("body").notNull(),
    status: templateStatusEnum("status").notNull().default("draft"),
    /** Hero Education's approval reference for material about a university (agreement, 5 Dec 2026). */
    heroRef: text("hero_ref"),
    /** For WhatsApp: the template name as approved by Meta. For SMS: the DLT template ID. */
    providerRef: text("provider_ref"),
    /** Picture sent with the message (email and WhatsApp only): blob path under outreach/. */
    imagePath: text("image_path"),
    createdById: uuid("created_by_id").references(() => teamMembers.id, { onDelete: "set null" }),
    approvedById: uuid("approved_by_id").references(() => teamMembers.id, { onDelete: "set null" }),
    approvedAt: ts("approved_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("message_templates_channel_idx").on(t.channel, t.status)],
);

export type AudienceFilters = {
  stage?: string;
  source?: string;
  owner?: string;
  course?: string;
  view?: string;
  from?: string;
  to?: string;
  tag?: string;
  /** Hand-picked students; when set, only these (still inside the sender's scope). */
  leadIds?: string[];
};

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    channel: channelEnum("channel").notNull(),
    templateId: uuid("template_id").references(() => messageTemplates.id, { onDelete: "set null" }),
    /** The template as it was when the campaign started, so later edits don't change what was sent. */
    subject: text("subject"),
    body: text("body").notNull(),
    imagePath: text("image_path"),
    filters: jsonb("filters").$type<AudienceFilters>().notNull().default({}),
    status: campaignStatusEnum("status").notNull().default("draft"),
    /** Test mode records everything but sends nothing to students. */
    testMode: boolean("test_mode").notNull().default(true),
    scheduledAt: ts("scheduled_at"),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
    total: integer("total").notNull().default(0),
    skipped: integer("skipped").notNull().default(0),
    createdById: uuid("created_by_id").references(() => teamMembers.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("campaigns_status_idx").on(t.status, t.scheduledAt)],
);

/** One student in one campaign. */
export const campaignMessages = pgTable(
  "campaign_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    /** Email address or 10-digit mobile the message goes to. */
    address: text("address").notNull(),
    status: messageStatusEnum("status").notNull().default("queued"),
    /** Why it was skipped or failed, in plain words. */
    reason: text("reason"),
    providerId: text("provider_id"),
    attempts: smallint("attempts").notNull().default(0),
    sentAt: ts("sent_at"),
    deliveredAt: ts("delivered_at"),
    openedAt: ts("opened_at"),
    clickedAt: ts("clicked_at"),
    repliedAt: ts("replied_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("campaign_messages_lead_uq").on(t.campaignId, t.leadId),
    index("campaign_messages_status_idx").on(t.campaignId, t.status),
    index("campaign_messages_lead_idx").on(t.leadId),
  ],
);

/** People who asked not to get campaign messages. "all" blocks every channel. */
export const contactOptouts = pgTable(
  "contact_optouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** email, whatsapp, sms, voice or all. */
    channel: text("channel").notNull(),
    /** Lower-case email or 10-digit mobile. */
    address: text("address").notNull(),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    reason: text("reason"),
    createdById: uuid("created_by_id").references(() => teamMembers.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("contact_optouts_uq").on(t.channel, t.address)],
);

export type TeamMember = typeof teamMembers.$inferSelect;
export type Lead = typeof leads.$inferSelect;
export type NewLead = typeof leads.$inferInsert;
export type Status = typeof statuses.$inferSelect;
export type Activity = typeof activities.$inferSelect;
export type Role = (typeof ROLES)[number];
export type Team = typeof teams.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type Partner = typeof partners.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type Payout = typeof partnerPayouts.$inferSelect;
export type Course = typeof courses.$inferSelect;
export type Application = typeof applications.$inferSelect;
export type LeadDocument = typeof leadDocuments.$inferSelect;
export type Appointment = typeof appointments.$inferSelect;
export type Automation = typeof automations.$inferSelect;
export type LeadSource = (typeof sourceEnum.enumValues)[number];
export type CallOutcome = (typeof outcomeEnum.enumValues)[number];
export type MessageTemplate = typeof messageTemplates.$inferSelect;
export type Campaign = typeof campaigns.$inferSelect;
export type CampaignMessage = typeof campaignMessages.$inferSelect;
export type Channel = (typeof channelEnum.enumValues)[number];
