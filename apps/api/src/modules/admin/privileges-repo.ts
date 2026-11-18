import { and, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { adminPrivilegeGrants, permissionGroupMembers, permissionGroups, users } from "../../db/schema.ts";

/**
 * 后台授权的数据访问。
 *
 * 只做事实：谁被授了什么、谁可以被授。判断「这个权限存在吗」属于 catalog，
 * 判断「你能不能授给别人」属于 service。
 */

/** jsonb 的列类型是 string[]，但库里可能有历史值；非数组一律当作没有。 */
function asPermissions(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** 这个人额外加入的权限组给的权限。 */
async function groupPermissionsOf(userId: string): Promise<string[]> {
  const rows = await db
    .select({ permissions: permissionGroups.permissions })
    .from(permissionGroupMembers)
    .innerJoin(permissionGroups, eq(permissionGroupMembers.groupId, permissionGroups.id))
    .where(eq(permissionGroupMembers.userId, userId));

  return rows.flatMap((row) => asPermissions(row.permissions));
}

/**
 * 这个人的主组（users.role 绑定的那个内置组）给的权限。
 *
 * 原来的 role === "moderator" / "admin" 判断全部换成了这里的产物：
 * 角色不再是硬编码的分支，而是一行可以改的权限清单。
 */
async function rolePermissionsOf(userId: string): Promise<string[]> {
  const rows = await db
    .select({ permissions: permissionGroups.permissions })
    .from(users)
    .innerJoin(permissionGroups, eq(permissionGroups.role, users.role))
    .where(eq(users.id, userId));

  return rows.flatMap((row) => asPermissions(row.permissions));
}

/**
 * 某人实际拥有的权限 = 单独授予的 + 主组给的 + 附加组给的。
 *
 * 合并发生在这里而不是每个调用点：分两处查会让「组里的权限」在
 * 某个接口上生效、在另一个接口上不生效，而那种 bug 很难被注意到。
 */
export async function listGrants(userId: string): Promise<string[]> {
  const [direct, grouped, roleGrouped] = await Promise.all([
    db
      .select({ privilege: adminPrivilegeGrants.privilege })
      .from(adminPrivilegeGrants)
      .where(eq(adminPrivilegeGrants.userId, userId)),
    groupPermissionsOf(userId),
    rolePermissionsOf(userId),
  ]);

  return [
    ...new Set([...direct.map((row) => row.privilege), ...grouped, ...roleGrouped]),
  ];
}

/** 有没有某项权限（含权限组给的）。 */
export async function hasGrant(userId: string, privilege: string): Promise<boolean> {
  return (await listGrants(userId)).includes(privilege);
}

/** 一次拿全表的授权，供「后台权限」列表页拼装使用。 */
export async function listAllGrants(): Promise<Array<{ userId: string; privilege: string }>> {
  return db
    .select({
      userId: adminPrivilegeGrants.userId,
      privilege: adminPrivilegeGrants.privilege,
    })
    .from(adminPrivilegeGrants);
}

/**
 * 整体替换某人的授权。
 *
 * 用事务而不是「先删再插」两条语句：两条之间失败会留下「一个权限都没有」，
 * 而那看起来正是用户想要的「全部取消」。差别在于他其实是想改掉其中一项。
 */
export async function replaceGrants(
  userId: string,
  privileges: string[],
  grantedBy: string | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(adminPrivilegeGrants).where(eq(adminPrivilegeGrants.userId, userId));
    if (privileges.length === 0) return;
    await tx.insert(adminPrivilegeGrants).values(
      privileges.map((privilege) => ({ userId, privilege, grantedBy })),
    );
  });
}

export interface GrantableUser {
  id: string;
  handle: string;
  displayName: string;
  role: "member" | "veteran" | "moderator" | "admin";
}

/**
 * 可以被授权的人。
 *
 * 两种模式：
 *   - 不带关键词：维护者、管理员，加上已经被授过权的人。
 *     一个几千人的站把全员列在权限页里，真正要操作的那几个人会被埋在下面。
 *   - 带关键词：按用户名或显示名在全站搜，用于「给某个普通成员单独开一项权限」。
 *
 * 为什么必须有第二种模式：只列维护者的话，想给一个普通成员开「管板块」
 * 就只剩「先把角色提到维护者」这一条路 —— 而那一步顺带给了
 * moderate / hide_post / suspend_user。为了一个小权限先发一大把权限，
 * 是把授权系统用成了提权捷径。
 */
export async function listGrantableUsers(query?: string): Promise<GrantableUser[]> {
  const keyword = (query ?? "").trim();
  const like = "%" + keyword + "%";

  const condition = keyword
    ? and(
        sql`${users.status} <> 'deleted'`,
        sql`(${users.handle} ilike ${like} or ${users.displayName} ilike ${like})`,
      )
    : and(
        sql`${users.status} <> 'deleted'`,
        sql`(
          users.role in ('moderator', 'admin')
          or exists (select 1 from admin_privilege_grants g where g.user_id = users."id")
        )`,
      );

  return db
    .select({
      id: users.id,
      handle: users.handle,
      displayName: users.displayName,
      role: users.role,
    })
    .from(users)
    .where(condition)
    .orderBy(sql`case users.role when 'admin' then 0 when 'moderator' then 1 else 2 end`, users.handle)
    .limit(keyword ? 50 : 200);
}

export async function findUserForGrant(userId: string): Promise<GrantableUser & { status: string } | null> {
  const rows = await db
    .select({
      id: users.id,
      handle: users.handle,
      displayName: users.displayName,
      role: users.role,
      status: users.status,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return rows[0] ?? null;
}
