import { notFound, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { writeAudit } from "../moderation/repo.ts";
import {
  ADMIN_PRIVILEGES,
  ADMIN_PRIVILEGE_KEYS,
  assertAdminPrivilege,
  type AdminPrivilegeDefinition,
} from "./privileges.ts";
import {
  findUserForGrant,
  listAllGrants,
  listGrantableUsers,
  replaceGrants,
  type GrantableUser,
} from "./privileges-repo.ts";

/**
 * 后台权限授予的业务逻辑。
 *
 * 「谁能授」和「授什么」是两件事：前者是 admin:privileges，后者是 ADMIN_PRIVILEGES。
 * 一个被授了 admin:privileges 的维护者可以继续授别人 —— 这是有意的，
 * 否则每次加人都要找管理员；代价是他也能把权限授回给自己人，所以这个权限
 * 本身应该只给真正信任的人。
 */

export interface PrivilegeUserItem extends GrantableUser {
  grants: string[];
}

export interface PrivilegesPayload {
  privileges: readonly AdminPrivilegeDefinition[];
  users: PrivilegeUserItem[];
  selfId: string;
}

export async function getPrivileges(actor: SessionUser, query?: string): Promise<PrivilegesPayload> {
  await assertAdminPrivilege(actor, "admin:privileges");

  const [userRows, grantRows] = await Promise.all([listGrantableUsers(query), listAllGrants()]);

  const byUser = new Map<string, string[]>();
  for (const grant of grantRows) {
    const list = byUser.get(grant.userId);
    if (list) list.push(grant.privilege);
    else byUser.set(grant.userId, [grant.privilege]);
  }

  return {
    privileges: ADMIN_PRIVILEGES,
    users: userRows.map((row) => ({ ...row, grants: byUser.get(row.id) ?? [] })),
    selfId: actor.id,
  };
}

export async function setPrivileges(
  actor: SessionUser,
  targetId: string,
  grants: string[],
  ip: string | null,
): Promise<{ grants: string[] }> {
  await assertAdminPrivilege(actor, "admin:privileges");

  const target = await findUserForGrant(targetId);
  if (!target) throw notFound("用户不存在");
  if (target.status === "deleted") throw validationFailed("已注销的账号不能授权");

  // 去重并逐个核对：库里只该出现 ADMIN_PRIVILEGES 里的键，
  // 否则权限表会积累一批永远匹配不上的历史键。
  const unique = [...new Set(grants)];
  for (const grant of unique) {
    if (!ADMIN_PRIVILEGE_KEYS.has(grant)) {
      throw validationFailed("未知的后台权限：" + grant, [
        { field: "grants", message: "权限不存在" },
      ]);
    }
  }

  await replaceGrants(targetId, unique, actor.id);

  await writeAudit({
    actorId: actor.id,
    action: "privilege.grant",
    targetType: "user",
    targetId,
    after: { grants: unique },
    ip,
  });

  return { grants: unique };
}
