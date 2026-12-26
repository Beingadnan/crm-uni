CREATE TYPE "public"."activity_type" AS ENUM('created', 'assigned', 'reassigned', 'call', 'whatsapp', 'note', 'status_change', 'follow_up_set', 'follow_up_done', 're_enquiry', 'edited', 'sla_breach');--> statement-breakpoint
CREATE TYPE "public"."notification_type" AS ENUM('assigned', 'reassigned', 're_enquiry', 'sla_breach', 'unassigned', 'follow_up_due', 'stage_alert');--> statement-breakpoint
CREATE TYPE "public"."call_outcome" AS ENUM('not_answered', 'busy', 'switched_off', 'wrong_number', 'spoke');--> statement-breakpoint
CREATE TYPE "public"."priority" AS ENUM('high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('super_admin', 'admin', 'director', 'branch_manager', 'team_leader', 'counsellor', 'admissions_officer', 'marketing_manager', 'finance');--> statement-breakpoint
CREATE TYPE "public"."lead_source" AS ENUM('meta', 'google_ads', 'google_lead_form', 'website', 'landing_page', 'whatsapp', 'phone', 'walk_in', 'portal', 'referral', 'partner', 'import', 'manual', 'other');--> statement-breakpoint
CREATE TABLE "activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"actor_id" uuid,
	"type" "activity_type" NOT NULL,
	"outcome" "call_outcome",
	"body" text,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ad_spend" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" date NOT NULL,
	"source" "lead_source" NOT NULL,
	"campaign" text DEFAULT '' NOT NULL,
	"ad_set" text DEFAULT '' NOT NULL,
	"ad_name" text DEFAULT '' NOT NULL,
	"amount_paise" integer NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"by_id" uuid,
	"filename" text NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"created" integer DEFAULT 0 NOT NULL,
	"repeats" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "intake_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"lead_id" uuid,
	"result" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ref" serial NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"phone_raw" text,
	"whatsapp" text,
	"email" text,
	"city" text,
	"state" text,
	"course" text,
	"university" text,
	"language" text,
	"qualification" text,
	"intake" text,
	"source" "lead_source" NOT NULL,
	"source_detail" text,
	"campaign" text,
	"ad_set" text,
	"ad_name" text,
	"form_name" text,
	"page" text,
	"external_id" text,
	"tracking" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status_key" text DEFAULT 'new_enquiry' NOT NULL,
	"owner_id" uuid,
	"assigned_at" timestamp with time zone,
	"first_contacted_at" timestamp with time zone,
	"last_activity_at" timestamp with time zone,
	"next_follow_up_at" timestamp with time zone,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"priority" "priority" DEFAULT 'medium' NOT NULL,
	"consent" boolean DEFAULT false NOT NULL,
	"stage_changed_at" timestamp with time zone,
	"enquiry_count" smallint DEFAULT 1 NOT NULL,
	"last_enquiry_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sla_alerted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"type" "notification_type" NOT NULL,
	"lead_id" uuid,
	"title" text NOT NULL,
	"body" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"role" "role" PRIMARY KEY NOT NULL,
	"permissions" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "routing_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"match" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"member_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "statuses" (
	"key" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"sort" smallint NOT NULL,
	"kind" text DEFAULT 'pipeline' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"is_contacted" boolean DEFAULT false NOT NULL,
	"is_qualified" boolean DEFAULT false NOT NULL,
	"is_applied" boolean DEFAULT false NOT NULL,
	"is_admitted" boolean DEFAULT false NOT NULL,
	"is_enrolled" boolean DEFAULT false NOT NULL,
	"is_junk" boolean DEFAULT false NOT NULL,
	"is_closed" boolean DEFAULT false NOT NULL,
	"needs_follow_up" boolean DEFAULT false NOT NULL,
	"tone" text DEFAULT 'neutral' NOT NULL,
	"next_action" text,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_user_id" text,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"role" "role" DEFAULT 'counsellor' NOT NULL,
	"team_id" uuid,
	"branch" text,
	"active" boolean DEFAULT true NOT NULL,
	"receives_leads" boolean DEFAULT true NOT NULL,
	"on_leave_until" date,
	"daily_cap" smallint DEFAULT 40 NOT NULL,
	"languages" text[] DEFAULT '{}'::text[] NOT NULL,
	"work_start" text DEFAULT '10:00' NOT NULL,
	"work_end" text DEFAULT '19:00' NOT NULL,
	"work_days" smallint[] DEFAULT '{1,2,3,4,5,6}'::smallint[] NOT NULL,
	"last_assigned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"branch" text,
	"leader_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_actor_id_team_members_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_id_team_members_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_by_id_team_members_id_fk" FOREIGN KEY ("by_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_events" ADD CONSTRAINT "intake_events_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_status_key_statuses_key_fk" FOREIGN KEY ("status_key") REFERENCES "public"."statuses"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_owner_id_team_members_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activities_lead_idx" ON "activities" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ad_spend_uq" ON "ad_spend" USING btree ("day","source","campaign","ad_set","ad_name");--> statement-breakpoint
CREATE INDEX "audit_created_idx" ON "audit_log" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "intake_events_key_uq" ON "intake_events" USING btree ("source","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_ref_uq" ON "leads" USING btree ("ref");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_phone_uq" ON "leads" USING btree ("phone") WHERE "leads"."phone" is not null;--> statement-breakpoint
CREATE INDEX "leads_email_idx" ON "leads" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "leads_owner_follow_idx" ON "leads" USING btree ("owner_id","next_follow_up_at");--> statement-breakpoint
CREATE INDEX "leads_status_idx" ON "leads" USING btree ("status_key");--> statement-breakpoint
CREATE INDEX "leads_created_idx" ON "leads" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "leads_assigned_idx" ON "leads" USING btree ("owner_id","assigned_at");--> statement-breakpoint
CREATE INDEX "leads_campaign_idx" ON "leads" USING btree ("campaign");--> statement-breakpoint
CREATE INDEX "notifications_member_idx" ON "notifications" USING btree ("member_id","read_at","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "team_members_email_uq" ON "team_members" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "team_members_auth_uq" ON "team_members" USING btree ("auth_user_id");