-- C-06 条目模块整体下线：删除 4 张表与 2 个枚举。
-- 执行前已核对生产库：entries / entry_sources / entry_revisions / links 均为 0 行（2026-11-28）。
-- 顺序按外键依赖：links 与两张子表都引用 entries，先删子表再删 entries。
DROP TABLE IF EXISTS "links";--> statement-breakpoint
DROP TABLE IF EXISTS "entry_revisions";--> statement-breakpoint
DROP TABLE IF EXISTS "entry_sources";--> statement-breakpoint
DROP TABLE IF EXISTS "entries";--> statement-breakpoint
DROP TYPE IF EXISTS "link_source";--> statement-breakpoint
DROP TYPE IF EXISTS "entry_status";
