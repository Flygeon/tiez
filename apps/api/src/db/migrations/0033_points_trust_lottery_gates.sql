ALTER TYPE "thread_kind" ADD VALUE IF NOT EXISTS 'lottery';
--> statement-breakpoint
ALTER TABLE "trust_rules" ADD COLUMN IF NOT EXISTS "min_points" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "trust_rules" ADD COLUMN IF NOT EXISTS "limits" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
UPDATE "trust_rules" SET "min_points" = 0, "limits" = '{"postIntervalMinutes":10,"dailyThreadLimit":5,"maxExternalLinks":2,"maxImagesPerPost":3,"dailyLikeLimit":20,"dmMode":"reply_only","canJoinLottery":false,"canCreateLottery":false,"maxReadGateLevel":0}'::jsonb WHERE "level" = 0;
--> statement-breakpoint
UPDATE "trust_rules" SET "min_points" = 30, "limits" = '{"postIntervalMinutes":1,"dailyThreadLimit":20,"maxExternalLinks":0,"maxImagesPerPost":0,"dailyLikeLimit":50,"dmMode":"all","canJoinLottery":true,"canCreateLottery":true,"maxReadGateLevel":1}'::jsonb WHERE "level" = 1;
--> statement-breakpoint
UPDATE "trust_rules" SET "min_points" = 200, "limits" = '{"postIntervalMinutes":0,"dailyThreadLimit":0,"maxExternalLinks":0,"maxImagesPerPost":0,"dailyLikeLimit":100,"dmMode":"all","canJoinLottery":true,"canCreateLottery":true,"maxReadGateLevel":2}'::jsonb WHERE "level" = 2;
--> statement-breakpoint
UPDATE "trust_rules" SET "min_points" = 800, "limits" = '{"postIntervalMinutes":0,"dailyThreadLimit":0,"maxExternalLinks":0,"maxImagesPerPost":0,"dailyLikeLimit":150,"dmMode":"all","canJoinLottery":true,"canCreateLottery":true,"maxReadGateLevel":3}'::jsonb WHERE "level" = 3;
--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN IF NOT EXISTS "min_trust_level" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN IF NOT EXISTS "lottery_prize" varchar(120);
--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN IF NOT EXISTS "lottery_winner_count" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN IF NOT EXISTS "lottery_winners" jsonb;
--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN IF NOT EXISTS "lottery_drawn_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lottery_entries" (
	"thread_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lottery_entries_thread_id_user_id_pk" PRIMARY KEY("thread_id","user_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lottery_entries" ADD CONSTRAINT "lottery_entries_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lottery_entries" ADD CONSTRAINT "lottery_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
