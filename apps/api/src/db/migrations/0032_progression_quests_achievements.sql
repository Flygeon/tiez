ALTER TABLE "trust_rules" ADD COLUMN IF NOT EXISTS "description" varchar(120) DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "quests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(40) NOT NULL,
	"title" varchar(80) NOT NULL,
	"period" varchar(16) DEFAULT 'daily' NOT NULL,
	"metric" varchar(32) NOT NULL,
	"target" integer DEFAULT 1 NOT NULL,
	"reward_points" integer DEFAULT 10 NOT NULL,
	"action_href" varchar(120) DEFAULT '/' NOT NULL,
	"action_label" varchar(24) DEFAULT '去看看' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "quests_slug_lower_idx" ON "quests" USING btree (lower("slug"));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "quest_claims" (
	"user_id" uuid NOT NULL,
	"quest_id" uuid NOT NULL,
	"period_key" varchar(16) NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	"claimed_at" timestamp with time zone,
	CONSTRAINT "quest_claims_user_id_quest_id_period_key_pk" PRIMARY KEY("user_id","quest_id","period_key")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "quest_claims" ADD CONSTRAINT "quest_claims_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "quest_claims" ADD CONSTRAINT "quest_claims_quest_id_quests_id_fk" FOREIGN KEY ("quest_id") REFERENCES "public"."quests"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "achievements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(40) NOT NULL,
	"title" varchar(60) NOT NULL,
	"description" varchar(160) NOT NULL,
	"category" varchar(24) DEFAULT 'post' NOT NULL,
	"tier" varchar(16) DEFAULT 'bronze' NOT NULL,
	"metric" varchar(32) NOT NULL,
	"target" integer DEFAULT 1 NOT NULL,
	"reward_points" integer DEFAULT 20 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "achievements_slug_lower_idx" ON "achievements" USING btree (lower("slug"));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_achievements" (
	"user_id" uuid NOT NULL,
	"achievement_id" uuid NOT NULL,
	"unlocked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	CONSTRAINT "user_achievements_user_id_achievement_id_pk" PRIMARY KEY("user_id","achievement_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "user_achievements" ADD CONSTRAINT "user_achievements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "user_achievements" ADD CONSTRAINT "user_achievements_achievement_id_achievements_id_fk" FOREIGN KEY ("achievement_id") REFERENCES "public"."achievements"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
INSERT INTO "quests" ("slug", "title", "period", "metric", "target", "reward_points", "action_href", "action_label", "sort_order") VALUES
('daily-check-in', '完成每日签到', 'daily', 'check_in', 1, 5, '/wallet', '去签到', 1),
('daily-reply', '发表 2 条回复', 'daily', 'reply_post', 2, 10, '/', '去回复', 2),
('daily-like', '给 3 个楼层点赞', 'daily', 'give_like', 3, 5, '/', '去看看', 3),
('daily-read', '阅读 3 篇主题', 'daily', 'read_thread', 3, 5, '/', '去阅读', 4),
('weekly-thread', '本周发布 1 篇主题', 'weekly', 'create_thread', 1, 25, '/new', '去发帖', 5),
('weekly-liked', '本周回复或发帖收到 3 个赞', 'weekly', 'receive_like', 3, 20, '/', '去互动', 6)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "achievements" ("slug", "title", "description", "category", "tier", "metric", "target", "reward_points", "sort_order") VALUES
('first-thread', '最初的结', '发布第 1 篇社区主题', 'post', 'bronze', 'thread_count', 1, 10, 1),
('helpful-replier', '有问必答', '累计发表 10 条可见回复', 'post', 'bronze', 'post_count', 10, 20, 2),
('prolific-writer', '笔耕不辍', '累计发表 50 条可见回复', 'post', 'silver', 'post_count', 50, 50, 3),
('first-likes', '初露锋芒', '累计收获 10 个赞', 'interact', 'bronze', 'received_likes', 10, 20, 4),
('popular-author', '广受好评', '累计收获 50 个赞', 'interact', 'gold', 'received_likes', 50, 80, 5),
('avid-reader', '博览群帖', '累计阅读 20 篇主题', 'streak', 'bronze', 'read_thread_count', 20, 20, 6),
('veteran-member', '社区常客', '注册满 30 天', 'streak', 'silver', 'account_age_days', 30, 50, 7),
('trust-lv3', '核心贡献者', '信任等级达到 Lv 3', 'rare', 'gold', 'trust_level', 3, 100, 8)
ON CONFLICT DO NOTHING;
