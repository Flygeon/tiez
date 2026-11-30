import { and, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { adminPrivilegeGrants, permissionGroupMembers, permissionGroups, users } from "../../db/schema.ts";

/** 后台授权的数据访问，只做事实：谁被授了什么、谁可以被授。 */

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

/** 这个人主组（users.role 绑定的内置组）给的权限，角色就是一行的权限清单。 */
async function rolePermissionsOf(userId: string): Promise<string[]> {
  const rows = await db
    .select({ permissions: permissionGroups.permissions })
    .from(users)
    .innerJoin(permissionGroups, eq(permissionGroups.role, users.role))
    .where(eq(users.id, userId));

  return rows.flatMap((row) => asPermissions(row.permissions));
}

/** 某人实际权限 = 单独授予 + 主组 + 附加组，合并只在这里做以免各调用点不一致。 */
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

/** 整体替换授权必须用事务，先删再插两条语句之间失败会留下「一个权限都没有」。 */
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

/** 可授权的人：不带关键词只列维护者/管理员与已授权者，带关键词则全站按名搜。 */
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
