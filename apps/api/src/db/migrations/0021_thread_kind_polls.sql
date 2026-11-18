-- 主题类型：讨论 / 提问 / 公告 / 投票。
--
-- 提问帖是唯一能采纳最佳答案的类型，所以老数据里已经有 solved_post_id 的
-- 主题一律回填成 question —— 它们本来就是「已解决」帖，语义不变。
-- 投票用两张表而不是一列：选项要能排序、票行要能按人唯一。
CREATE TYPE "public"."thread_kind" AS ENUM('discussion', 'question', 'announcement', 'poll');--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN "kind" "thread_kind" DEFAULT 'discussion' NOT NULL;--> statement-breakpoint
UPDATE "threads" SET "kind" = 'question' WHERE "solved_post_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE "poll_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"label" varchar(60) NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);--> statement-breakpoint
CREATE TABLE "poll_votes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "poll_options" ADD CONSTRAINT "poll_options_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poll_votes" ADD CONSTRAINT "poll_votes_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poll_votes" ADD CONSTRAINT "poll_votes_option_id_poll_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."poll_options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poll_votes" ADD CONSTRAINT "poll_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "poll_options_thread_idx" ON "poll_options" USING btree ("thread_id");--> statement-breakpoint
CREATE UNIQUE INDEX "poll_votes_thread_user_idx" ON "poll_votes" USING btree ("thread_id","user_id");