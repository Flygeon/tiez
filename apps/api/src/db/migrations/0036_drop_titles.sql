-- 头衔功能整体下线：删掉 users.title_id 与 titles 表。
-- 执行前已核对生产库：titles 5 行，仅 1 个用户（admin→新人）有分配；用户已确认连数据一起删（2026-11-28）。
-- 先删列（连带外键），再删表；索引随表消失。
ALTER TABLE "users" DROP COLUMN IF EXISTS "title_id";--> statement-breakpoint
DROP TABLE IF EXISTS "titles";
