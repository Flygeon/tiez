-- 社区功能一批（2026-11-28）：阅读进度、通知偏好、关注版块/标签、帖子高亮、浏览器推送。
-- ADD VALUE 新值不在本迁移里使用，可与建表同处一个事务。
ALTER TYPE "public"."notify_kind" ADD VALUE IF NOT EXISTS 'watched';
--> statement-breakpoint
ALTER TABLE "thread_reads" ADD COLUMN IF NOT EXISTS "last_floor" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "notify_prefs" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN IF NOT EXISTS "highlight_until" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "board_follows" (
	"user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"board_id" uuid NOT NULL REFERENCES "public"."boards"("id") ON DELETE cascade,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_follows_user_id_board_id_pk" PRIMARY KEY("user_id","board_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_follows_board_idx" ON "board_follows" USING btree ("board_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tag_follows" (
	"user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"tag_id" uuid NOT NULL REFERENCES "public"."tags"("id") ON DELETE cascade,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tag_follows_user_id_tag_id_pk" PRIMARY KEY("user_id","tag_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tag_follows_tag_idx" ON "tag_follows" USING btree ("tag_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "push_subscriptions_endpoint_idx" ON "push_subscriptions" USING btree ("endpoint");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "push_subscriptions_user_idx" ON "push_subscriptions" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "posts_created_idx" ON "posts" USING btree ("created_at");
