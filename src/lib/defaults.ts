import type { Status } from "../db/schema.ts";

export type Monitoring = {
  /** Minutes with no activity, while on shift and with students waiting, before someone counts as idle. */
  idleMinutes: number;
  /** This many calls logged inside 5 minutes counts as a burst (likely logged without calling). */
  burstCalls: number;
  /** India time the daily summary goes to the owner and admins; "" = off. */
  summaryAt: string;
  /** Break time in a day above which it's flagged. */
  maxBreakMinutes: number;
};

export const MONITORING_DEFAULTS: Monitoring = { idleMinutes: 45, burstCalls: 8, summaryAt: "18:30", maxBreakMinutes: 60 };


type Flags = Partial<Status>;
const P = (key: string, label: string, sort: number, f: Flags = {}): Status => st(key, label, sort, "pipeline", f);
const O = (key: string, label: string, sort: number, f: Flags = {}): Status => st(key, label, sort, "outcome", { isClosed: true, ...f });
const C = { isContacted: true };
const Q = { isContacted: true, isQualified: true };
const A = { ...Q, isApplied: true };

/** The admission pipeline and outcomes from the CRM plan. Old sheet labels are kept as aliases for imports. */
export const DEFAULT_STATUSES: Status[] = [
  P("new_enquiry", "New Enquiry", 1, { nextAction: "Call within 15 minutes", tone: "info", aliases: ["New - not called", "New"] }),
  P("assigned", "Assigned", 2, { nextAction: "Make the first call now", tone: "info" }),
  P("contact_attempted", "Contact Attempted", 3, { nextAction: "Try again and send a WhatsApp", tone: "warn", aliases: ["Not reachable (retrying)"] }),
  P("contacted", "Contacted", 4, { nextAction: "Find their course and budget, then set the next step", ...C, needsFollowUp: true }),
  P("interested", "Interested", 5, { nextAction: "Book a counselling session", ...Q, needsFollowUp: true, tone: "good", aliases: ["Interested"] }),
  P("counselling_scheduled", "Counselling Scheduled", 6, { nextAction: "Hold the session at the booked time", ...Q, needsFollowUp: true, tone: "good" }),
  P("counselling_completed", "Counselling Completed", 7, { nextAction: "Send the application link and fees", ...Q, needsFollowUp: true, tone: "good", aliases: ["Counselled"] }),
  P("application_started", "Application Started", 8, { nextAction: "Help them finish the application", ...Q, needsFollowUp: true, tone: "good" }),
  P("application_submitted", "Reg Done", 9, { nextAction: "Ask for the documents", ...A, needsFollowUp: true, tone: "good", aliases: ["Applied", "Application Submitted", "Registration Done"] }),
  P("documents_pending", "Documents Pending", 10, { nextAction: "Chase the missing documents", ...A, needsFollowUp: true, tone: "good" }),
  P("documents_verified", "Documents Done", 11, { nextAction: "Share the admission fee details", ...A, needsFollowUp: true, tone: "good", aliases: ["Documents Verified"] }),
  P("admission_fee_pending", "Admission Fee Pending", 12, { nextAction: "Confirm the fee is paid", ...A, needsFollowUp: true, tone: "good" }),
  P("admitted", "Admission", 13, { nextAction: "Confirm enrolment", ...A, isAdmitted: true, tone: "best", aliases: ["Admitted", "Admission Done"] }),
  P("enrolled", "Enrolled", 14, { ...A, isAdmitted: true, isEnrolled: true, isClosed: true, tone: "best" }),
  O("not_interested", "Not Interested", 20, { ...C, needsReason: true, aliases: ["Not interested"] }),
  O("not_eligible", "Not Eligible", 21, { ...C, needsReason: true, aliases: ["Not eligible"] }),
  O("not_reachable", "Not Reachable", 22, { tone: "warn" }),
  O("lost", "Lost", 23, { ...C, needsReason: true }),
  O("duplicate", "Duplicate", 24, { isJunk: true, tone: "bad", aliases: ["Duplicate"] }),
  O("invalid", "Invalid / Wrong number", 25, { isJunk: true, tone: "bad", aliases: ["Wrong number (junk)", "Never enquired (junk)"] }),
  // Junk: put aside; counsellors can call these when they have time. Never moves on its own.
  O("junk", "Junk", 27, { isJunk: true, tone: "bad", aliases: ["Junk"] }),
  // Future intake keeps a far-off follow-up instead of closing.
  st("future_intake", "Future Intake", 26, "outcome", { nextAction: "Call before the next intake opens", ...C, needsFollowUp: true, aliases: ["Interested - later"] }),
];

function st(key: string, label: string, sort: number, kind: string, extra: Flags = {}): Status {
  return {
    key,
    label,
    sort,
    kind,
    active: true,
    isContacted: false,
    isQualified: false,
    isApplied: false,
    isAdmitted: false,
    isEnrolled: false,
    isJunk: false,
    isClosed: false,
    needsFollowUp: false,
    tone: "neutral",
    nextAction: null,
    aliases: [],
    requiredFields: [],
    allowedFrom: [],
    needsReason: false,
    ...extra,
  };
}

/** How long to wait after a failed call before the next try. The first call is attempt 1. */
export type CadenceStep = { minutes: number } | { nextMorning: true; plusDays?: number };

export type DistributionMode = "round_robin" | "load_balanced" | "random" | "weighted" | "performance";
export const DISTRIBUTION_LABEL: Record<DistributionMode, string> = {
  round_robin: "Take turns (round robin)",
  load_balanced: "Fewest open leads first",
  random: "Random",
  weighted: "Weighted turns",
  performance: "Best converter first",
};
export type CustomField = { key: string; label: string; type: "text" | "number" | "date" | "select"; options: string[] };

export type CrmSettings = {
  distribution: {
    /**
     * round_robin: take turns. load_balanced: fewest open leads first. random: anyone available.
     * weighted: turns in proportion to each person's weight. performance: best recent conversion first.
     */
    mode: DistributionMode;
    /** Prefer people on shift; if nobody is on shift, still assign and set the first call for their shift start. */
    preferOnShift: boolean;
    /**
     * Only people signed in for today's shift get new leads; others wait in Unassigned for the first
     * one to sign in. Off: every active person gets leads, signed in or not (the old behaviour).
     */
    onlySignedIn?: boolean;
    /** Backup people who get the lead when nobody else can (all on leave, full or off). */
    fallbackIds: string[];
    /** Most new, not-yet-called leads one person holds at a time; 0 = no limit. */
    maxUncalled: number;
  };
  duplicates: {
    /** Same email, different phone: treat as the same student (otherwise only flagged for review). */
    mergeOnEmail: boolean;
    /** Flag leads with the same name and course (or city) as possible duplicates to review. */
    flagSameName: boolean;
  };
  /** Extra questions admins add to every lead. */
  customFields: CustomField[];
  campuses: string[];
  departments: string[];
  /** The standard document checklist; courses can have their own. */
  documentTypes: string[];
  /** Team monitoring: idle alerts, burst detection, daily summary time. */
  monitoring: Monitoring;
  /** Why leads are lost; asked when someone closes a lead. */
  closeReasons: string[];
  /** Labels admins allow on students (Hot, Working professional…). */
  tags: string[];
  /** Office holidays (YYYY-MM-DD): no SLA clock, no "not started" flags, follow-ups skip them. */
  holidays: string[];
  /** Shown on partner statements and exports. */
  business: { name: string; email: string; phone: string; whatsapp: string; website: string; address: string; gstin: string };
  sla: {
    /** Minutes (counted from when the lead reaches the counsellor's shift) for the first call. */
    firstCallMinutes: number;
    /** Hand the lead to the next person when the first call is this late. 0 = never. Used when minutesPerLead is 0. */
    reassignAfterMinutes: number;
    /** Working minutes a counsellor gets per lead they receive; leads still not called when the time is up move on. 0 = off. */
    minutesPerLead: number;
    /** A called lead with no work from its counsellor for this many days (and no follow-up still ahead) moves on. 0 = off. */
    staleDays: number;
  };
  cadence: {
    afterFailedCall: CadenceStep[];
    /** Status set after the last failed try. */
    closeStatus: string;
  };
  reEnquiry: {
    /** A closed lead (except Admitted) that enquires again goes back to New. */
    reopenClosed: boolean;
  };
  universities: string[];
  courses: string[];
  /** Admission sessions, e.g. "July 2027". */
  intakes: string[];
  /** Ready-made WhatsApp messages counsellors pick from. */
  messageTemplates: { name: string; text: string }[];
  /** Ready-made notes with a next follow-up, for logging calls quickly. */
  followUpTemplates: { name: string; note: string; inDays: number; hour: number; stage?: string }[];
};

export const DEFAULT_SETTINGS: CrmSettings = {
  distribution: { mode: "round_robin", preferOnShift: true, onlySignedIn: true, fallbackIds: [], maxUncalled: 15 },
  duplicates: { mergeOnEmail: false, flagSameName: true },
  customFields: [],
  campuses: [],
  departments: [],
  monitoring: MONITORING_DEFAULTS,
  closeReasons: [
    "Fees too high",
    "Chose another university",
    "Wants a regular (offline) course",
    "Not eligible (marks or qualification)",
    "No longer interested",
    "No response after many tries",
    "Enquired by mistake",
    "Will join a later session",
    "Other",
  ],
  tags: ["Working professional", "Needs EMI", "Parent decides", "Referral", "Fresher"],
  holidays: [],
  business: { name: "Success Mentorix", email: "", phone: "", whatsapp: "", website: "https://www.successmentorix.com", address: "", gstin: "" },
  documentTypes: ["10th marksheet", "12th marksheet", "Graduation marksheet", "Photo ID (Aadhaar or PAN)", "Passport-size photo"],
  sla: { firstCallMinutes: 15, reassignAfterMinutes: 180, minutesPerLead: 3, staleDays: 3 },
  cadence: {
    afterFailedCall: [
      { minutes: 60 },
      { minutes: 240 },
      { nextMorning: true },
      { nextMorning: true, plusDays: 1 },
      { nextMorning: true, plusDays: 1 },
    ],
    closeStatus: "not_reachable",
  },
  reEnquiry: { reopenClosed: true },
  universities: [],
  courses: [],
  intakes: [],
  messageTemplates: [
    { name: "First message", text: "Hi {name}, this is {counsellor} from Success Mentorix. You asked about {course}. When is a good time for a short call? Counselling is free." },
    { name: "Missed your call", text: "Hi {name}, I tried calling you about {course}. Reply with a good time and I'll call back. {counsellor}, Success Mentorix" },
    { name: "Application reminder", text: "Hi {name}, a reminder to finish your {course} application. Tell me if anything is stuck and I'll help. {counsellor}" },
    { name: "Documents pending", text: "Hi {name}, to move your admission forward please share the pending documents. {counsellor}, Success Mentorix" },
  ],
  followUpTemplates: [
    { name: "No answer", note: "No answer. Will try again.", inDays: 0, hour: 17 },
    { name: "Call again later", note: "Asked to call back later.", inDays: 1, hour: 11 },
    { name: "Interested in admission", note: "Interested. Shared programme details.", inDays: 1, hour: 11, stage: "interested" },
    { name: "Course information shared", note: "Sent course information on WhatsApp.", inDays: 2, hour: 11, stage: "contacted" },
    { name: "Fees discussion", note: "Discussed fees as the university publishes them.", inDays: 2, hour: 12, stage: "counselling_completed" },
    { name: "Parent discussion pending", note: "Will discuss with parents.", inDays: 3, hour: 18, stage: "interested" },
    { name: "Application reminder", note: "Reminded to complete the application.", inDays: 2, hour: 11, stage: "application_started" },
    { name: "Documents pending", note: "Waiting for documents.", inDays: 2, hour: 11, stage: "documents_pending" },
    { name: "Admission fee pending", note: "Fee payment pending.", inDays: 1, hour: 11, stage: "admission_fee_pending" },
  ],
};

/** Asked when someone moves an existing follow-up. */
export const RESCHEDULE_REASONS = [
  "Student asked to call later",
  "Student busy or in class",
  "Couldn't reach, trying later",
  "Waiting for documents or fees",
  "Parent to decide",
  "My schedule changed",
  "Other",
] as const;

/** What a counsellor can ask their team leader for help with. */
export const HELP_KINDS = [
  "Needs senior counselling",
  "Student has complex questions",
  "Fee or scholarship clarification",
  "Course guidance",
  "University guidance",
  "Admission issue",
  "Document issue",
  "Student complaint",
  "Other",
] as const;
