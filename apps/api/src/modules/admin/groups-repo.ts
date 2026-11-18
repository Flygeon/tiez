import { and, asc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { permissionGroupMembers, permissionGroups, users } from "../../db/schema.ts";

/**
 * 权限组的数据访问。
 *
 * 成员用整体替换而不是逐个增删：后台的编辑界面本来就是「勾选一群人 → 保存」，
 * 逐个增删会让界面与接口对不上，也会让「保存时少勾了一个人」变成一次静默保留。
 */
export interface GroupRow {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  permissions: string[];
  /** 内置组 = 四个角色对应的那一行，不能删、标识不能改。 */
  isBuiltin: boolean;
  /** 绑定的角色档位；null = 纯自定义组。 */
  role: "member" | "veteran" | "moderator" | "admin" | null;
  createdAt: Date;
  updatedAt: Date;
  memberCount: number;
}

function toGroupRow(row: Omit<GroupRow, "permissions"> & { permissions: unknown }): GroupRow {
  return {
    ...row,
    // jsonb 的运行时值不可信：历史数据里可能是 null 或字符串。
    permissions: Array.isArray(row.permissions) ? (row.permissions as string[]) : [],
  };
}

export async function listGroups(query?: string): Promise<GroupRow[]> {
  const keyword = (query ?? "").trim();
  const like = "%" + keyword + "%";
  const condition: SQL | undefined = keyword
    ? or(ilike(permissionGroups.name, like), ilike(permissionGroups.slug, like))
    : undefined;

  const rows = await db
    .select({
      id: permissionGroups.id,
      slug: permissionGroups.slug,
      name: permissionGroups.name,
      description: permissionGroups.description,
      permissions: permissionGroups.permissions,
      isBuiltin: permissionGroups.isBuiltin,
      role: permissionGroups.role,
      createdAt: permissionGroups.createdAt,
      updatedAt: permissionGroups.updatedAt,
      memberCount: sql<number>`(select count(*)::int from permission_group_members m where m.group_id = ${permissionGroups.id})`,
    })
    .from(permissionGroups)
    .where(condition)
    .orderBy(asc(permissionGroups.name));

  return rows.map((row) => toGroupRow({ ...row, memberCount: Number(row.memberCount) }));
}

export async function findGroup(id: string): Promise<GroupRow | null> {
  const rows = await db
    .select({
      id: permissionGroups.id,
      slug: permissionGroups.slug,
      name: permissionGroups.name,
      description: permissionGroups.description,
      permissions: permissionGroups.permissions,
      isBuiltin: permissionGroups.isBuiltin,
      role: permissionGroups.role,
      createdAt: permissionGroups.createdAt,
      updatedAt: permissionGroups.updatedAt,
      memberCount: sql<number>`(select count(*)::int from permission_group_members m where m.group_id = ${permissionGroups.id})`,
    })
    .from(permissionGroups)
    .where(eq(permissionGroups.id, id))
    .limit(1);

  const row = rows[0];
  return row ? toGroupRow({ ...row, memberCount: Number(row.memberCount) }) : null;
}

export async function insertGroup(input: {
  slug: string;
  name: string;
  description: string | null;
  permissions: string[];
}): Promise<GroupRow> {
  const [created] = await db.insert(permissionGroups).values(input).returning({ id: permissionGroups.id });
  const group = created ? await findGroup(created.id) : null;
  if (!group) throw new Error("权限组刚建好却读不回来");
  return group;
}

export async function updateGroup(
  id: string,
  patch: { slug?: string; name?: string; description?: string | null; permissions?: string[] },
): Promise<GroupRow | null> {
  const values = {
    ...patch,
    updatedAt: new Date(),
  };
  await db.update(permissionGroups).set(values).where(eq(permissionGroups.id, id));
  return findGroup(id);
}

export async function deleteGroup(id: string): Promise<boolean> {
  const rows = await db.delete(permissionGroups).where(eq(permissionGroups.id, id)).returning({ id: permissionGroups.id });
  return rows.length > 0;
}

export interface GroupMember {
  id: string;
  handle: string;
  displayName: string;
  role: "member" | "veteran" | "moderator" | "admin";
}

export async function listGroupMembers(groupId: string): Promise<GroupMember[]> {
  return db
    .select({
      id: users.id,
      handle: users.handle,
      displayName: users.displayName,
      role: users.role,
    })
    .from(permissionGroupMembers)
    .innerJoin(users, eq(permissionGroupMembers.userId, users.id))
    .where(and(eq(permissionGroupMembers.groupId, groupId), sql`${users.status} <> 'deleted'`))
    .orderBy(asc(users.handle));
}

/** 整体替换成员。空数组 = 清空这个组。 */
export async function replaceGroupMembers(
  groupId: string,
  userIds: string[],
  addedBy: string | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(permissionGroupMembers).where(eq(permissionGroupMembers.groupId, groupId));
    if (userIds.length === 0) return;
    await tx
      .insert(permissionGroupMembers)
      .values(userIds.map((userId) => ({ groupId, userId, addedBy })))
      .onConflictDoNothing();
  });
}

/** 这批人里哪些不是有效账号。用来在写入前一次性挡掉拼错的 id。 */
export async function findInvalidUserIds(userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = await db
    .select({ id: users.id, status: users.status })
    .from(users)
    // 用 inArray 而不是手写 any(数组)：后者会被 drizzle 当成单个参数传下去，
    // Postgres 收到的就是 '800aceca-…' 这样一串裸值，报 malformed array literal。
    .where(inArray(users.id, userIds));
  const valid = new Set(rows.filter((row) => row.status !== "deleted").map((row) => row.id));
  return userIds.filter((id) => !valid.has(id));
}