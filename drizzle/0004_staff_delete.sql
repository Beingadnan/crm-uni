ALTER TABLE "team_members" ALTER COLUMN "work_end" SET DEFAULT '18:00';--> statement-breakpoint
ALTER TABLE "team_members" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
UPDATE "statuses" SET "label" = 'Reg Done' WHERE "key" = 'application_submitted' AND "label" = 'Application Submitted';--> statement-breakpoint
UPDATE "statuses" SET "label" = 'Documents Done' WHERE "key" = 'documents_verified' AND "label" = 'Documents Verified';--> statement-breakpoint
UPDATE "statuses" SET "label" = 'Admission' WHERE "key" = 'admitted' AND "label" = 'Admitted';--> statement-breakpoint
UPDATE "team_members" SET "work_end" = '18:00' WHERE "work_end" = '19:00';
