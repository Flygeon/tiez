CREATE TYPE "public"."entry_status" AS ENUM('draft', 'published', 'archived');--> statement-breakpoint
CREATE TYPE "public"."link_source" AS ENUM('entry', 'post');--> statement-breakpoint
CREATE TABLE "entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(120) NOT NULL,
	"title" varchar(200) NOT NULL,
	"body_html" text NOT NULL,
	"body_text" text NOT NULL,
	"body_tokens" text DEFAULT '' NOT NULL,
	"title_tokens" text DEFAULT '' NOT NULL,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce("entries"."title_tokens", '')), 'A') || setweight(to_tsvector('simple', coalesce("entries"."body_tokens", '')), 'B')) STORED
);
--> statement-breakpoint
CREATE TABLE "entry_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"editor_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"title" varchar(200) NOT NULL,
	"body_html" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entry_sources" (
	"entry_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"note" text,
	CONSTRAINT "entry_sources_entry_id_thread_id_pk" PRIMARY KEY("entry_id","thread_id")
);
--> statement-breakpoint
CREATE TABLE "links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_entry_id" uuid NOT NULL,
	"source_type" "link_source" NOT NULL,
	"source_entry_id" uuid,
	"source_post_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_revisions" ADD CONSTRAINT "entry_revisions_entry_id_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_revisions" ADD CONSTRAINT "entry_revisions_editor_id_users_id_fk" FOREIGN KEY ("editor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_sources" ADD CONSTRAINT "entry_sources_entry_id_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_sources" ADD CONSTRAINT "entry_sources_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_target_entry_id_entries_id_fk" FOREIGN KEY ("target_entry_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_source_entry_id_entries_id_fk" FOREIGN KEY ("source_entry_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_source_post_id_posts_id_fk" FOREIGN KEY ("source_post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "entries_slug_lower_idx" ON "entries" USING btree (lower("slug"));--> statement-breakpoint
CREATE INDEX "entries_search_idx" ON "entries" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "entries_published_idx" ON "entries" USING btree ("updated_at") WHERE "entries"."status" = 'published';--> statement-breakpoint
CREATE INDEX "entries_title_trgm_idx" ON "entries" USING gin ("title" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "entry_revisions_entry_idx" ON "entry_revisions" USING btree ("entry_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "links_entry_unique_idx" ON "links" USING btree ("target_entry_id","source_entry_id") WHERE "links"."source_type" = 'entry';--> statement-breakpoint
CREATE UNIQUE INDEX "links_post_unique_idx" ON "links" USING btree ("target_entry_id","source_post_id") WHERE "links"."source_type" = 'post';--> statement-breakpoint
CREATE INDEX "links_source_entry_idx" ON "links" USING btree ("source_entry_id") WHERE "links"."source_type" = 'entry';--> statement-breakpoint
CREATE INDEX "links_source_post_idx" ON "links" USING btree ("source_post_id") WHERE "links"."source_type" = 'post';

--> statement-breakpoint
/**
 * links 的「恰好一个来源列非空」必须由数据库保证。
 *
 * 应用层判这条规则是不够的：任何一次手写 insert、任何一次迁移脚本，
 * 都可能留下一条既没有 source_entry_id 也没有 source_post_id 的孤儿行 ——
 * 它不指向任何来源，反查时永远查不到，但会一直留在表里。
 * drizzle-kit 不会从 schema 生成 CHECK，所以这里手写。
 */
ALTER TABLE "links" ADD CONSTRAINT "links_source_exactly_one" CHECK (
  (source_type = 'entry' AND source_entry_id IS NOT NULL AND source_post_id IS NULL) OR
  (source_type = 'post'  AND source_post_id  IS NOT NULL AND source_entry_id IS NULL)
);
