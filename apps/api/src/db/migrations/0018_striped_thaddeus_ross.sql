CREATE TABLE "permission_group_members" (
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"added_by" uuid,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "permission_group_members_group_id_user_id_pk" PRIMARY KEY("group_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "permission_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(32) NOT NULL,
	"name" varchar(32) NOT NULL,
	"description" varchar(200),
	"permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "titles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(32) NOT NULL,
	"name" varchar(24) NOT NULL,
	"description" varchar(120),
	"min_posts" integer DEFAULT 0 NOT NULL,
	"min_likes" integer DEFAULT 0 NOT NULL,
	"min_days" integer DEFAULT 0 NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "title_id" uuid;--> statement-breakpoint
ALTER TABLE "permission_group_members" ADD CONSTRAINT "permission_group_members_group_id_permission_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."permission_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_group_members" ADD CONSTRAINT "permission_group_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_group_members" ADD CONSTRAINT "permission_group_members_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "permission_group_members_user_idx" ON "permission_group_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "permission_groups_slug_lower_idx" ON "permission_groups" USING btree (lower("slug"));--> statement-breakpoint
CREATE UNIQUE INDEX "titles_slug_lower_idx" ON "titles" USING btree (lower("slug"));--> statement-breakpoint
CREATE INDEX "titles_priority_idx" ON "titles" USING btree ("priority");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
INSERT INTO "titles" ("slug", "name", "description", "min_posts", "min_likes", "min_days", "priority") VALUES
	('newcomer', '新人', '刚刚注册', 0, 0, 0, 0),
	('regular', '常客', '发过一些帖子，也待了一阵', 10, 0, 7, 10),
	('contributor', '活跃成员', '持续发帖，也被别人认可', 30, 10, 7, 20),
	('veteran', '资深成员', '长期参与，积累了一批内容', 200, 50, 90, 30),
	('legend', '元老', '在这里待了一年，写过很多东西', 500, 150, 365, 40)
ON CONFLICT (lower("slug")) DO NOTHING;