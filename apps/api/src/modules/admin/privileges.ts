import { forbidden } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { hasGrant } from "./privileges-repo.ts";

/** 后台细粒度权限：权限清单显式、路由→权限集中一处且未命中 fail-closed。 */

export interface AdminPrivilegeDefinition {
  key: string;
  label: string;
}

export const ADMIN_PRIVILEGES: readonly AdminPrivilegeDefinition[] = [
  { key: "admin:users", label: "成员与角色" },
  { key: "admin:boards", label: "板块" },
  { key: "admin:tags", label: "标签整理" },
  { key: "admin:settings", label: "站点设置" },
  { key: "admin:privileges", label: "后台权限授予" },
];

export const ADMIN_PRIVILEGE_KEYS: ReadonlySet<string> = new Set(
  ADMIN_PRIVILEGES.map((privilege) => privilege.key),
);

/** 权限组装后台权限 + 站内能力，站内能力也走权限组而不是角色。 */
export interface GroupPermissionDefinition extends AdminPrivilegeDefinition {
  description: string;
  /** 面板里分组显示用。 */
  category: "基础" | "站内" | "后台";
}

/** 权限全集：组里勾了什么，/api/auth/me 的 capabilities 就出现什么。 */
export const GROUP_PERMISSIONS: readonly GroupPermissionDefinition[] = [
  { key: "read", label: "浏览", description: "看板块、主题与楼层", category: "基础" },
  { key: "write", label: "发言", description: "发回复、编辑自己的楼层", category: "基础" },
  { key: "create_thread", label: "发起主题", description: "开新主题并带标签", category: "基础" },
  { key: "moderate", label: "站内维护", description: "处理举报、锁定主题、看治理统计", category: "站内" },
  { key: "hide_post", label: "隐藏楼层", description: "把违规楼层从公开视图里摘掉", category: "站内" },
  { key: "suspend_user", label: "禁言", description: "暂停某个成员的发言", category: "站内" },
  {
    key: "view_hidden_poll",
    label: "查看非公开投票",
    description: "投票设为「仅发帖人可见」时也能看到票数",
    category: "站内",
  },
  { key: "manage_boards", label: "板块管理", description: "新建与修改板块、指定板块维护者", category: "后台" },
  { key: "manage_roles", label: "角色管理", description: "改成员的主组", category: "后台" },
  { key: "admin_access", label: "进入后台", description: "侧栏出现管理后台入口", category: "后台" },
  { key: "admin:users", label: "成员与角色", description: "成员列表、改主组、禁言、邀请码", category: "后台" },
  { key: "admin:boards", label: "板块", description: "新建、修改、删除板块", category: "后台" },
  { key: "admin:tags", label: "标签整理", description: "改名与合并标签", category: "后台" },
  { key: "admin:settings", label: "站点设置", description: "站点信息、注册方式、内容限制", category: "后台" },
  { key: "admin:privileges", label: "后台权限授予", description: "给成员单独开权限、管理权限组", category: "后台" },
];

export const GROUP_PERMISSION_KEYS: ReadonlySet<string> = new Set(
  GROUP_PERMISSIONS.map((permission) => permission.key),
);

/** 路由→权限按前缀匹配，返回 null 表示未登记，调用方必须当成只有管理员能进。 */
export function privilegeForPath(path: string): string | null {
  if (path.startsWith("/api/admin/users")) return "admin:users";
  // 邀请码决定「谁能进来」，与成员管理同属一扇门（见 admin/service.ts 的说明）。
  if (path.startsWith("/api/admin/invitations")) return "admin:users";
  if (path.startsWith("/api/admin/boards")) return "admin:boards";
  if (path.startsWith("/api/admin/tags")) return "admin:tags";
  if (path.startsWith("/api/admin/settings")) return "admin:settings";
  if (path.startsWith("/api/admin/privileges")) return "admin:privileges";
  // 权限组本身就是「给谁开什么」，和逐项授权是同一件事的两个入口。
  if (path.startsWith("/api/admin/groups")) return "admin:privileges";
  // 信任等级的规则决定「谁解锁了什么」，和角色权限是同一类事，同门。
  if (path.startsWith("/api/admin/trust")) return "admin:users";
  if (path.startsWith("/api/admin/progression")) return "admin:users";
  // 积分规则就是站点配置的一部分：货币、等级档位、手动增减都归 admin:settings。
  if (path.startsWith("/api/admin/currency")) return "admin:settings";
  return null;
}

/** 只看权限不看角色；管理员组必须始终保留 admin:privileges 与 admin:users。 */
export async function assertAdminPrivilege(user: SessionUser, privilege: string): Promise<void> {
  if (user.status !== "active") throw forbidden("账号状态异常");
  if (await hasGrant(user.id, privilege)) return;
  throw forbidden("需要管理员权限");
}
