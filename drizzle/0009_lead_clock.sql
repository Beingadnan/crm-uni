ALTER TABLE "leads" ADD COLUMN "call_deadline_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "first_call_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "last_work_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "auto_transferred_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "leads_call_deadline_idx" ON "leads" USING btree ("call_deadline_at") WHERE "leads"."first_call_at" is null and "leads"."owner_id" is not null;--> statement-breakpoint
CREATE INDEX "leads_work_idx" ON "leads" USING btree ("owner_id","last_work_at");--> statement-breakpoint
-- Leads already called count as called by their current owner; their last work is their last activity.
UPDATE "leads" SET "first_call_at" = coalesce("first_contacted_at", "last_activity_at", "assigned_at") WHERE "attempts" > 0 AND "owner_id" IS NOT NULL;--> statement-breakpoint
UPDATE "leads" SET "last_work_at" = "last_activity_at" WHERE "attempts" > 0;--> statement-breakpoint
-- Leads still waiting for a first call keep the old 3-hour allowance from when they were given.
UPDATE "leads" SET "call_deadline_at" = "assigned_at" + interval '180 minutes' WHERE "attempts" = 0 AND "owner_id" IS NOT NULL AND "assigned_at" IS NOT NULL;--> statement-breakpoint
INSERT INTO "statuses" ("key", "label", "sort", "kind", "active", "is_closed", "is_junk", "tone", "aliases") VALUES ('junk', 'Junk', 27, 'outcome', true, true, true, 'bad', '{Junk}') ON CONFLICT ("key") DO NOTHING;
