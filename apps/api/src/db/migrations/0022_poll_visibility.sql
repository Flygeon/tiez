CREATE TYPE "public"."poll_visibility" AS ENUM('public', 'after_vote', 'author_only');
--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN "poll_visibility" "poll_visibility" DEFAULT 'public' NOT NULL;
