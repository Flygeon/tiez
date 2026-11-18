import { forbidden } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { hasGrant, listGrants } from "./privileges-repo.ts";

/**
 * 后台细粒度权限。
 *
 * 学的是 NodeBB 的两条做法：
 *   1. **权限清单是显式的**，不是散落在各个 if 里的角色判断；
 *   2. **路由到权限的映射集中在一处，未命中的路由 fail-closed** ——
 *      新加一个后台路由时，忘了登记不会「悄悄放行」，而是只有管理员能进。
 *
 * 为什么不直接沿用 role === "admin"：后台要做的事已经分成几块
 * （成员、板块、设置、授权），而「能改板块」和「能改人的角色」的风险完全不同。
 * 角色是身份的粗分类，权限是能力的细分类，两者不该互相替代。
 */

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

/**
 * 权限组能装的东西。
 *
 * 比后台权限多两项站内能力：能不能处理举报（moderate）与能不能写条目（entry.write）。
 * 这两件事原来只认角色（moderator / 信任等级 3），导致「给某个普通成员开一项
 * 管举报的权限」只能通过把他提成维护者来实现 —— 而那一步顺带给了隐藏楼层、
 * 禁言、看后台统计。权限组存在的意义就是不再用角色当权限用。
 */
export interface GroupPermissionDefinition extends AdminPrivilegeDefinition {
  description: string;
  /** 面板里分组显示用。 */
  category: "基础" | "站内" | "后台";
}

/**
 * 一组权限能装的全部东西。
 *
 * 这张清单就是 capabilities 的全集：组里勾了什么，/api/auth/me 的 capabilities
 * 里就会出现什么，前端据此决定按钮与入口。
 *
 * 前六项是站内能力（原来写在 if (role === ...) 里），后九项是后台能力
 * （原来是 admin 角色一把抓）。角色升级成组之后，两者都只是清单里的一行。
 */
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
  { key: "entry.write", label: "编辑条目", description: "新建与修改知识条目", category: "站内" },
  { key: "manage_boards", label: "板块管理", description: "新建与修改板块、指定板块维护者", category: "后台" },
  { key: "manage_roles", label: "角色管理", description: "改成员的主组", category: "后台" },
  { key: "admin_access", label: "进入后台", description: "侧栏出现管理后台入口", category: "后台" },
  { key: "admin:users", label: "成员与角色", description: "成员列表、改主组、禁言、邀请码、头衔", category: "后台" },
  { key: "admin:boards", label: "板块", description: "新建、修改、删除板块", category: "后台" },
  { key: "admin:tags", label: "标签整理", description: "改名与合并标签", category: "后台" },
  { key: "admin:settings", label: "站点设置", description: "站点信息、注册方式、内容限制", category: "后台" },
  { key: "admin:privileges", label: "后台权限授予", description: "给成员单独开权限、管理权限组", category: "后台" },
];

export const GROUP_PERMISSION_KEYS: ReadonlySet<string> = new Set(
  GROUP_PERMISSIONS.map((permission) => permission.key),
);

/**
 * 路由 → 权限。
 *
 * 按前缀匹配而不是正则全路径：路由参数（:id）会让正则越写越脆，
 * 而这里每个后台模块本来就独占一个前缀。
 * 返回 null 表示「没有登记」——调用方必须当成「只有管理员能进」。
 */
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
  // 头衔属于成员身份的一部分，与成员管理同门。
  if (path.startsWith("/api/admin/titles")) return "admin:users";
  // 信任等级的规则决定「谁解锁了什么」，和角色权限是同一类事，同门。
  if (path.startsWith("/api/admin/trust")) return "admin:users";
  // 积分规则就是站点配置的一部分：货币、等级档位、手动增减都归 admin:settings。
  if (path.startsWith("/api/admin/currency")) return "admin:settings";
  return null;
}

/**
 * 判定某人能不能做某件后台的事。
 *
 * 只看权限，不看角色 —— 角色已经是权限组的一行，再留一个 role === "admin" 的
 * 旁路，会让「管理员组的权限可以改」变成一句空话。
 *
 * 防锁死靠的是另一条更窄的规则：管理员组必须始终保留 admin:privileges 与
 * admin:users（见 groups-service.ts 的 assertAdminGroupIntact），其余项随便改。
 */
export async function assertAdminPrivilege(user: SessionUser, privilege: string): Promise<void> {
  if (user.status !== "active") throw forbidden("账号状态异常");
  if (await hasGrant(user.id, privilege)) return;
  throw forbidden("需要管理员权限");
}

/** 这个人实际拥有的后台权限（主组 + 附加组 + 单独授予）。 */
export async function listEffectivePrivileges(user: SessionUser): Promise<string[]> {
  const granted = await listGrants(user.id);
  return granted.filter((key) => ADMIN_PRIVILEGE_KEYS.has(key));
}
