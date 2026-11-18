-- 角色升级成权限组：内置组、角色绑定、默认权限。
--
-- 为什么把角色落成组：原来「给某人开一项权限」只能提角色，而提角色顺带给了
-- 一堆别的。现在四个角色就是四行权限组，改权限不用再改代码，
-- 自定义组则补上「这一档人之外的临时授权」。

ALTER TABLE "permission_groups" ADD COLUMN IF NOT EXISTS "is_builtin" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "permission_groups" ADD COLUMN IF NOT EXISTS "role" "user_role";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "permission_groups_role_idx" ON "permission_groups" USING btree ("role");--> statement-breakpoint

-- 默认权限与原 capabilitiesOf 逐项对齐，升级当天行为不变。
INSERT INTO "permission_groups" ("slug", "name", "description", "permissions", "is_builtin", "role")
VALUES
  ('member', '成员', '注册即可进入的一组能力', '["read","write","create_thread"]'::jsonb, true, 'member'),
  ('veteran', '资深成员', '信任等级达到 3 后自动升级的一组能力', '["read","write","create_thread"]'::jsonb, true, 'veteran'),
  ('moderator', '维护者', '处理举报、隐藏楼层、禁言', '["read","write","create_thread","moderate","hide_post","suspend_user"]'::jsonb, true, 'moderator'),
  ('admin', '管理员', '全站权限，默认拥有全部权限项', '["read","write","create_thread","moderate","hide_post","suspend_user","entry.write","manage_boards","manage_roles","admin_access","admin:users","admin:boards","admin:tags","admin:settings","admin:privileges"]'::jsonb, true, 'admin')
-- 唯一索引建在 lower(slug) 上，冲突推断也得用同一个表达式。
ON CONFLICT (lower("slug")) DO NOTHING;