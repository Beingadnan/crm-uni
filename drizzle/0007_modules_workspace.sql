CREATE TYPE "public"."help_status" AS ENUM('pending', 'acknowledged', 'in_progress', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."partner_payment_status" AS ENUM('paid', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."partner_request_status" AS ENUM('submitted', 'under_review', 'responded', 'resolved');--> statement-breakpoint
ALTER TYPE "public"."application_status" ADD VALUE 'ready';--> statement-breakpoint
ALTER TYPE "public"."application_status" ADD VALUE 'info_requested';--> statement-breakpoint
ALTER TYPE "public"."application_status" ADD VALUE 'on_hold';--> statement-breakpoint
ALTER TYPE "public"."payout_status" ADD VALUE 'on_hold';--> statement-breakpoint
ALTER TYPE "public"."payout_status" ADD VALUE 'rejected';--> statement-breakpoint
ALTER TYPE "public"."task_status" ADD VALUE 'in_progress' BEFORE 'done';--> statement-breakpoint
ALTER TYPE "public"."task_status" ADD VALUE 'waiting';--> statement-breakpoint
ALTER TYPE "public"."task_status" ADD VALUE 'blocked';--> statement-breakpoint
CREATE TABLE "document_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"blob_path" text NOT NULL,
	"file_name" text,
	"mime" text,
	"size" integer,
	"status" "document_status",
	"note" text,
	"uploaded_by" uuid,
	"uploaded_at" timestamp with time zone,
	"replaced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "help_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid,
	"requester_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"urgent" boolean DEFAULT false NOT NULL,
	"note" text NOT NULL,
	"status" "help_status" DEFAULT 'pending' NOT NULL,
	"response" text,
	"responded_by" uuid,
	"responded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "partner_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ref" serial NOT NULL,
	"partner_id" uuid NOT NULL,
	"payout_id" uuid NOT NULL,
	"amount_paise" integer NOT NULL,
	"status" "partner_payment_status" DEFAULT 'paid' NOT NULL,
	"method" text,
	"reference" text,
	"paid_on" date NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "partner_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ref" serial NOT NULL,
	"partner_id" uuid NOT NULL,
	"lead_id" uuid,
	"kind" text NOT NULL,
	"note" text NOT NULL,
	"status" "partner_request_status" DEFAULT 'submitted' NOT NULL,
	"response" text,
	"responded_by" uuid,
	"responded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"author_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "ref" serial NOT NULL;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "deadline" date;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "fee_paise" integer;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "next_action" text;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "offer_type" text;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "offer_deadline" date;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "student_decision" text;--> statement-breakpoint
ALTER TABLE "partner_payouts" ADD COLUMN "calculated_paise" integer;--> statement-breakpoint
ALTER TABLE "partner_payouts" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "partner_payouts" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "partner_payouts" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "targets" ADD COLUMN "daily_calls" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "ref" serial NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "blocker" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "recurrence" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "series_id" uuid;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_lead_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."lead_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_uploaded_by_team_members_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "help_requests" ADD CONSTRAINT "help_requests_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "help_requests" ADD CONSTRAINT "help_requests_requester_id_team_members_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "help_requests" ADD CONSTRAINT "help_requests_responded_by_team_members_id_fk" FOREIGN KEY ("responded_by") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_payments" ADD CONSTRAINT "partner_payments_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_payments" ADD CONSTRAINT "partner_payments_payout_id_partner_payouts_id_fk" FOREIGN KEY ("payout_id") REFERENCES "public"."partner_payouts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_payments" ADD CONSTRAINT "partner_payments_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_requests" ADD CONSTRAINT "partner_requests_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_requests" ADD CONSTRAINT "partner_requests_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_requests" ADD CONSTRAINT "partner_requests_responded_by_team_members_id_fk" FOREIGN KEY ("responded_by") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_author_id_team_members_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_versions_doc_idx" ON "document_versions" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "help_requester_idx" ON "help_requests" USING btree ("requester_id","created_at");--> statement-breakpoint
CREATE INDEX "help_status_idx" ON "help_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "partner_payments_partner_idx" ON "partner_payments" USING btree ("partner_id");--> statement-breakpoint
CREATE INDEX "partner_payments_payout_idx" ON "partner_payments" USING btree ("payout_id");--> statement-breakpoint
CREATE INDEX "partner_requests_partner_idx" ON "partner_requests" USING btree ("partner_id","created_at");--> statement-breakpoint
CREATE INDEX "task_comments_task_idx" ON "task_comments" USING btree ("task_id","created_at");--> statement-breakpoint
ALTER TABLE "partner_payouts" ADD CONSTRAINT "partner_payouts_approved_by_team_members_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_series_uq" ON "tasks" USING btree ("series_id","due_at");