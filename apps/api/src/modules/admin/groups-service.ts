import { isUniqueViolation } from "../../lib/db-errors.ts";
import { conflict, forbidden, notFound, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { GROUP_PERMISSIONS, GROUP_PERMISSION_KEYS, assertAdminPrivilege } from "./privileges.ts";
import { writeAudit } from "../moderation/repo.ts";
import {
  deleteGroup as deleteGroupRow,
  findGroup,
  findInvalidUserIds,
  insertGroup,
  listGroupMembers,
  listGroups,
  replaceGroupMembers,
  updateGroup as updateGroupRow,
  type GroupRow,
} from "./groups-repo.ts";

/**
 * 权限组的业务逻辑。
 *
 * 组只承载权限键，不承载「条件」（按板块、按时段、按文件大小）——条件引擎是另一套东西，
 * 论坛规模还撑不起它，硬上会让每条判定都变成一次配置解释。
 */
export interface GroupItem {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  permissions: string[];
  /** 内置组 = 原来的四个角色，不能删除、标识不能改。 */
  isBuiltin: boolean;
  /** 绑定的角色档位；null = 自定义组。 */
  role: "member" | "veteran" | "moderator" | "admin" | null;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

function toGroupItem(row: GroupRow): GroupItem {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    permissions: row.permissions,
    isBuiltin: row.isBuiltin,
    role: row.role,
    memberCount: Number(row.memberCount),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 未知权限键一律拒：写进去也不会生效，只会让人以为已经生效。 */
function assertKnownPermissions(permissions: string[]): string[] {
  const unknown = permissions.filter((key) => !GROUP_PERMISSION_KEYS.has(key));
  if (unknown.length > 0) {
    throw validationFailed("权限项不存在", unknown.map((key) => ({ field: "permissions", message: key })));
  }
  return [...new Set(permissions)];
}

export async function getGroups(actor: SessionUser, query = ""): Promise<{ groups: GroupItem[]; permissions: typeof GROUP_PERMISSIONS }> {
  await assertAdminPrivilege(actor, "admin:privileges");
  const groups = await listGroups(query);
  return { groups: groups.map(toGroupItem), permissions: GROUP_PERMISSIONS };
}

export interface CreateGroupInput {
  slug: string;
  name: string;
  description?: string;
  permissions?: string[];
}

export async function createGroup(actor: SessionUser, input: CreateGroupInput, ip: string | null): Promise<GroupItem> {
  await assertAdminPrivilege(actor, "admin:privileges");
  const permissions = assertKnownPermissions(input.permissions ?? []);

  let created: GroupRow;
  try {
    created = await insertGroup({
      slug: input.slug,
      name: input.name,
      description: input.description?.trim() ? input.description.trim() : null,
      permissions,
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict("这个标识已经被占用了");
    throw error;
  }

  await writeAudit({
    actorId: actor.id,
    action: "group.create",
    targetType: "permission_group",
    targetId: created.id,
    before: null,
    after: { slug: created.slug, name: created.name, permissions: created.permissions },
    ip,
  });

  return toGroupItem(created);
}

export interface UpdateGroupInput {
  slug?: string;
  name?: string;
  description?: string | null;
  permissions?: string[];
}

export async function updateGroup(
  actor: SessionUser,
  groupId: string,
  input: UpdateGroupInput,
  ip: string | null,
): Promise<GroupItem> {
  await assertAdminPrivilege(actor, "admin:privileges");
  const current = await findGroup(groupId);
  if (!current) throw notFound("权限组不存在");

  const patch: UpdateGroupInput = {};
  // 内置组的标识就是 users.role 的对应键，改了会让这一档人全部失去权限。
  if (input.slug !== undefined && input.slug !== current.slug && current.isBuiltin) {
    throw validationFailed("内置权限组的标识不能修改", [
      { field: "slug", message: "内置权限组的标识不能修改" },
    ]);
  }
  if (input.slug !== undefined) patch.slug = input.slug;
  if (input.name !== undefined) patch.name = input.name;
  if (input.description !== undefined) patch.description = input.description;
  if (input.permissions !== undefined) {
    patch.permissions = assertKnownPermissions(input.permissions);
    // 管理员组必须留着两扇门：能改权限、能改成员。其余项随便改。
    if (current.role === "admin") {
      const missing = ["admin:privileges", "admin:users"].filter(
        (key) => !patch.permissions?.includes(key),
      );
      if (missing.length > 0) {
        throw validationFailed("管理员组必须保留这两项权限", missing.map((key) => ({ field: "permissions", message: key })));
      }
    }
  }

  let updated: GroupRow | null;
  try {
    updated = await updateGroupRow(groupId, patch);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict("这个标识已经被占用了");
    throw error;
  }
  if (!updated) throw notFound("权限组不存在");

  await writeAudit({
    actorId: actor.id,
    action: "group.update",
    targetType: "permission_group",
    targetId: groupId,
    before: { slug: current.slug, name: current.name, permissions: current.permissions },
    after: { slug: updated.slug, name: updated.name, permissions: updated.permissions },
    ip,
  });

  return toGroupItem(updated);
}

export async function deleteGroup(actor: SessionUser, groupId: string, ip: string | null): Promise<{ id: string }> {
  await assertAdminPrivilege(actor, "admin:privileges");
  const current = await findGroup(groupId);
  if (!current) throw notFound("权限组不存在");
  // 内置组绑着 users.role：删掉它，这一档人立刻变成没有任何权限的普通账号。
  if (current.isBuiltin) throw forbidden("内置权限组不能删除");

  await deleteGroupRow(groupId);
  await writeAudit({
    actorId: actor.id,
    action: "group.delete",
    targetType: "permission_group",
    targetId: groupId,
    before: { slug: current.slug, name: current.name, permissions: current.permissions, memberCount: current.memberCount },
    after: null,
    ip,
  });

  return { id: groupId };
}

export async function getGroupMembers(actor: SessionUser, groupId: string) {
  await assertAdminPrivilege(actor, "admin:privileges");
  const group = await findGroup(groupId);
  if (!group) throw notFound("权限组不存在");
  return { group: toGroupItem(group), members: await listGroupMembers(groupId) };
}

export async function setGroupMembers(
  actor: SessionUser,
  groupId: string,
  userIds: string[],
  ip: string | null,
) {
  await assertAdminPrivilege(actor, "admin:privileges");
  const group = await findGroup(groupId);
  if (!group) throw notFound("权限组不存在");

  const unique = [...new Set(userIds)];
  const invalid = await findInvalidUserIds(unique);
  if (invalid.length > 0) {
    throw validationFailed("有成员不存在或已注销", invalid.map((id) => ({ field: "userIds", message: id })));
  }

  await replaceGroupMembers(groupId, unique, actor.id);
  await writeAudit({
    actorId: actor.id,
    action: "group.members",
    targetType: "permission_group",
    targetId: groupId,
    before: { memberCount: group.memberCount },
    after: { memberCount: unique.length, userIds: unique },
    ip,
  });

  return { group: toGroupItem((await findGroup(groupId)) ?? group), members: await listGroupMembers(groupId) };
}