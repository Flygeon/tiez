-- 索引整理（2026-11-28）。
-- 1. posts_thread_floor_idx 与唯一约束 posts_thread_floor_unq 的索引同列同序，纯属重复，每次插楼层白写一份。
-- 2. 首页按 is_pinned DESC, last_posted_at|created_at DESC, id DESC 排序翻页，补同向部分索引（只收未删除主题）。
DROP INDEX IF EXISTS "posts_thread_floor_idx";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "threads_home_recent_idx" ON "threads" USING btree ("is_pinned" DESC, "last_posted_at" DESC, "id" DESC) WHERE "threads"."deleted_at" is null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "threads_home_newest_idx" ON "threads" USING btree ("is_pinned" DESC, "created_at" DESC, "id" DESC) WHERE "threads"."deleted_at" is null;
