import { conflict, forbidden, notFound, validationFailed } from "../../lib/errors.ts";
import { generateStrongPassword } from "../../lib/bootstrap.ts";
import { hashPassword } from "../../lib/password.ts";
import { deleteSessionsOfUser, updatePasswordHash } from "../auth/repo.ts";
import type { SessionUser } from "../../lib/session.ts";
import { findUserStatus, setUserStatus, writeAudit } from "../moderation/repo.ts";
import { deleteUserAccount } from "../moderation/service.ts";
import { assertAdminPrivilege } from "./privileges.ts";
import { generateInvitationCode } from "../invitations/service.ts";
import {
  findInvitationById,
  insertInvitation,
  listInvitations,
  revokeInvitation,
  type InvitationRow,
} from "../invitations/repo.ts";
import { getSettings } from "../settings/service.ts";
import {
  listBoardModerators,
  replaceBoardModerators,
  type BoardModeratorItem,
} from "../board/repo.ts";
import { findUserForGrant, hasGrant, type GrantableUser } from "./privileges-repo.ts";
import {
  auditOverview,
  countAdmins,
  countThreadsInBoard,
  countThreadsWithTag,
  createBoard,
  deleteBoardRow,
  findBoardByIdAdmin,
  findTagById,
  findUserBrief,
  listBoardsAdmin,
  listTagsAdmin,
  listUsers,
  mergeTagRows,
  pruneAuditLogs,
  updateBoard,
  updateTagRow,
  updateUserRole,
  type AdminBoardRow,
  type AdminTagRow,
  type AdminUserRow,
} from "./repo.ts";

/** 管理后台业务逻辑：moderator 管内容、admin 管结构与角色，两条线分开。 */

export type Role = "member" | "veteran" | "moderator" | "admin";

/** 按权限表判定能不能做某件后台的事，权限清单与路由映射都在 privileges.ts。 */

/* ---------- 用户管理 ---------- */

export interface UserListItem {
  id: string;
  /** 会员编号，注册顺序，从 1 开始。 */
  memberNo: number;
  handle: string;
  displayName: string;
  email: string | null;
  role: Role;
  status: string;
  trustLevel: number;
  createdAt: string;
  lastSeenAt: string | null;
  threadCount: number;
  postCount: number;
}

function toUserItem(row: AdminUserRow): UserListItem {
  return {
    id: row.id,
    memberNo: row.memberNo,
    handle: row.handle,
    displayName: row.displayName,
    email: row.email,
    role: row.role,
    status: row.status,
    trustLevel: row.trustLevel,
    createdAt: row.createdAt.toISOString(),
    lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
    threadCount: row.threadCount,
    postCount: row.postCount,
  };
}

export async function getUsers(
  user: SessionUser,
  params: { q?: string; role?: string; status?: string; offset?: string; limit?: string },
): Promise<{ users: UserListItem[]; total: number; offset: number; limit: number }> {
  await assertAdminPrivilege(user, "admin:users");

  const role =
    params.role === "member" ||
    params.role === "veteran" ||
    params.role === "moderator" ||
    params.role === "admin"
      ? params.role
      : undefined;

  // 不传状态时默认隐藏已注销账号，想查需显式选「已注销」。
  const status =
    params.status === "active" || params.status === "suspended" || params.status === "deleted"
      ? params.status
      : undefined;

  const limit = Math.min(Math.max(Number.parseInt(params.limit ?? "20", 10) || 20, 1), 100);
  const offset = Math.max(Number.parseInt(params.offset ?? "0", 10) || 0, 0);

  const { rows, total } = await listUsers({
    query: params.q?.trim() || undefined,
    role,
    status,
    offset,
    limit,
  });

  return { users: rows.map(toUserItem), total, offset, limit };
}

export async function setUserRole(
  actor: SessionUser,
  targetId: string,
  role: Role,
  ip: string | null,
): Promise<{ role: Role }> {
  await assertAdminPrivilege(actor, "admin:users");

  const target = await findUserBrief(targetId);
  if (!target) throw notFound("用户不存在");

  /** 不能改自己的角色：唯一管理员会把自己锁在后台外。 */
  if (targetId === actor.id) {
    throw validationFailed("不能修改自己的角色");
  }

  /** 不能降级最后一个管理员：站点必须始终至少有一个能进后台的人。 */
  if (target.role === "admin" && role !== "admin") {
    const admins = await countAdmins();
    if (admins <= 1) {
      throw conflict("这是最后一个管理员，不能降级");
    }
  }

  await updateUserRole(targetId, role);

  await writeAudit({
    actorId: actor.id,
    action: "user.role",
    targetType: "user",
    targetId,
    before: { role: target.role },
    after: { role },
    ip,
  });

  return { role };
}

/* ---------- 板块管理 ---------- */

export interface BoardItem {
  id: string;
  slug: string;
  name: string;
  summary: string | null;
  position: number;
  threadCount: number;
}

function toBoardItem(row: AdminBoardRow): BoardItem {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    summary: row.summary,
    position: row.position,
    threadCount: row.threadCount,
  };
}

/** 板块 slug 出现在 /b/:slug，只允许小写字母数字与连字符。 */
const BOARD_SLUG = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;

export async function getBoards(user: SessionUser): Promise<{ boards: BoardItem[] }> {
  await assertAdminPrivilege(user, "admin:boards");
  const rows = await listBoardsAdmin();
  return { boards: rows.map(toBoardItem) };
}

export async function postBoard(
  user: SessionUser,
  input: { slug: string; name: string; summary?: string; position?: number },
  ip: string | null,
): Promise<BoardItem> {
  await assertAdminPrivilege(user, "admin:boards");

  const slug = input.slug.trim().toLowerCase();
  if (!BOARD_SLUG.test(slug)) {
    throw validationFailed("板块 slug 只能用字母、数字与连字符", [
      { field: "slug", message: "格式不正确" },
    ]);
  }

  let created: { id: string; slug: string };
  try {
    created = await createBoard({
      slug,
      name: input.name.trim(),
      summary: input.summary?.trim() || null,
      position: input.position ?? 100,
    });
  } catch (error) {
    // 唯一索引冲突 → 409，而不是让 23505 变成 500。
    if (
      typeof error === "object" &&
      error !== null &&
      ((error as { code?: unknown }).code === "23505" ||
        (error as { cause?: { code?: unknown } }).cause?.code === "23505")
    ) {
      throw conflict("这个 slug 已经被占用了");
    }
    throw error;
  }

  await writeAudit({
    actorId: user.id,
    action: "board.create",
    targetType: "board",
    targetId: created.id,
    after: { slug, name: input.name },
    ip,
  });

  const row = await findBoardByIdAdmin(created.id);
  if (!row) throw notFound("板块创建后查不到");
  return toBoardItem(row);
}

export async function patchBoard(
  user: SessionUser,
  boardId: string,
  input: { name?: string; summary?: string | null; position?: number },
  ip: string | null,
): Promise<BoardItem> {
  await assertAdminPrivilege(user, "admin:boards");

  const before = await findBoardByIdAdmin(boardId);
  if (!before) throw notFound("板块不存在");

  /** slug 不可改：它已出现在 URL、外部链接与 [[链接]] 里，改了会让所有地址失效。 */
  await updateBoard(boardId, {
    ...(input.name !== undefined ? { name: input.name.trim() } : {}),
    ...(input.summary !== undefined ? { summary: input.summary } : {}),
    ...(input.position !== undefined ? { position: input.position } : {}),
  });

  await writeAudit({
    actorId: user.id,
    action: "board.update",
    targetType: "board",
    targetId: boardId,
    before: { name: before.name, summary: before.summary, position: before.position },
    after: input,
    ip,
  });

  const after = await findBoardByIdAdmin(boardId);
  if (!after) throw notFound("板块不存在");
  return toBoardItem(after);
}

/* ---------- 成员处置 ---------- */

/** 后台禁言/解禁与治理台共用 users.status 与同一批审计动作。 */
export async function setUserSuspension(
  actor: SessionUser,
  targetId: string,
  suspended: boolean,
  ip: string | null,
): Promise<{ status: "active" | "suspended" }> {
  await assertAdminPrivilege(actor, "admin:users");

  const target = await findUserStatus(targetId);
  if (!target) throw notFound("用户不存在");

  if (target.status === "deleted") {
    throw validationFailed("账号已注销，不能再改状态");
  }

  // 不能禁言自己：锁在外面之后没有第二个人能解开。
  if (targetId === actor.id) throw validationFailed("不能禁言自己");

  const next = suspended ? "suspended" : "active";
  if (target.status === next) return { status: next };

  await setUserStatus(targetId, next);
  await writeAudit({
    actorId: actor.id,
    action: suspended ? "user.suspend" : "user.unsuspend",
    targetType: "user",
    targetId,
    before: { status: target.status },
    after: { status: next },
    ip,
  });

  return { status: next };
}

/** 删除账号只允许 role = admin，物理删还是软删由 deleteUserAccount 决定。 */
export async function deleteAccount(
  actor: SessionUser,
  targetId: string,
  ip: string | null,
): Promise<{ mode: "hard" | "soft"; handle: string }> {
  await assertAdminPrivilege(actor, "admin:users");
  // 不能删自己：删完就没有人能恢复，连你自己也回不来。
  if (targetId === actor.id) throw validationFailed("不能删除自己的账号");
  return deleteUserAccount(actor, targetId, ip);
}

/** 重置密码：无邮件设施只能一次性显示临时密码，明文不进审计，并踢掉该账号全部会话。 */
export async function resetUserPassword(
  actor: SessionUser,
  targetId: string,
  ip: string | null,
): Promise<{ handle: string; password: string; revokedSessions: number }> {
  await assertAdminPrivilege(actor, "admin:users");

  const target = await findUserStatus(targetId);
  if (!target) throw notFound("用户不存在");
  if (target.status === "deleted") throw validationFailed("账号已注销，不能重置密码");

  const password = generateStrongPassword();
  await updatePasswordHash(targetId, await hashPassword(password));
  const revokedSessions = await deleteSessionsOfUser(targetId);

  await writeAudit({
    actorId: actor.id,
    action: "user.password.reset",
    targetType: "user",
    targetId,
    before: null,
    after: { revokedSessions },
    ip,
  });

  return { handle: target.handle, password, revokedSessions };
}
/* ---------- 板块：删除 ---------- */

/** 只允许删空板块：有主题就拒绝，不做「连主题一起删」的不可逆批量删除。 */
export async function deleteBoard(
  user: SessionUser,
  boardId: string,
  ip: string | null,
): Promise<{ id: string }> {
  await assertAdminPrivilege(user, "admin:boards");

  const board = await findBoardByIdAdmin(boardId);
  if (!board) throw notFound("板块不存在");

  const threadCount = await countThreadsInBoard(boardId);
  if (threadCount > 0) {
    throw validationFailed("板块下还有 " + threadCount + " 个主题，不能删除", [
      { field: "boardId", message: "先把主题移走或归档" },
    ]);
  }

  await deleteBoardRow(boardId);

  await writeAudit({
    actorId: user.id,
    action: "board.delete",
    targetType: "board",
    targetId: boardId,
    before: { slug: board.slug, name: board.name, position: board.position },
    after: null,
    ip,
  });

  return { id: boardId };
}

/* ---------- 标签整理 ---------- */

export interface TagItem {
  id: string;
  slug: string;
  name: string;
  usageCount: number;
}

function toTagItem(row: AdminTagRow): TagItem {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    usageCount: row.usageCount,
  };
}

export async function getTags(
  user: SessionUser,
  query = "",
): Promise<{ tags: TagItem[] }> {
  await assertAdminPrivilege(user, "admin:tags");
  const rows = await listTagsAdmin(query.trim());
  return { tags: rows.map(toTagItem) };
}

/** 标签 slug 可改（只出现在筛选参数里），唯一索引冲突翻成 409。 */
export async function patchTag(
  user: SessionUser,
  tagId: string,
  input: { name?: string; slug?: string },
  ip: string | null,
): Promise<TagItem> {
  await assertAdminPrivilege(user, "admin:tags");

  const before = await findTagById(tagId);
  if (!before) throw notFound("标签不存在");

  const name = input.name?.trim();
  const slug = input.slug?.trim().toLowerCase();

  try {
    await updateTagRow(tagId, {
      ...(name !== undefined ? { name } : {}),
      ...(slug !== undefined ? { slug } : {}),
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      ((error as { code?: unknown }).code === "23505" ||
        (error as { cause?: { code?: unknown } }).cause?.code === "23505")
    ) {
      throw conflict("这个标签名已经被占用了");
    }
    throw error;
  }

  await writeAudit({
    actorId: user.id,
    action: "tag.update",
    targetType: "tag",
    targetId: tagId,
    before: { name: before.name, slug: before.slug },
    after: { name: name ?? before.name, slug: slug ?? before.slug },
    ip,
  });

  const after = await findTagById(tagId);
  if (!after) throw notFound("标签不存在");
  return toTagItem(after);
}

/** 合并标签把 source 的主题全部移交 target 再删 source，不可撤销，审计记下双方快照。 */
export async function mergeTag(
  user: SessionUser,
  sourceId: string,
  targetId: string,
  ip: string | null,
): Promise<{ mergedThreads: number; target: TagItem }> {
  await assertAdminPrivilege(user, "admin:tags");

  if (sourceId === targetId) throw validationFailed("不能把标签合并到自己");

  const source = await findTagById(sourceId);
  if (!source) throw notFound("要合并的标签不存在");
  const target = await findTagById(targetId);
  if (!target) throw notFound("目标标签不存在");

  const mergedThreads = await countThreadsWithTag(sourceId);
  await mergeTagRows(sourceId, targetId);

  await writeAudit({
    actorId: user.id,
    action: "tag.merge",
    targetType: "tag",
    targetId: targetId,
    before: { source: { id: source.id, slug: source.slug, name: source.name } },
    after: { target: { id: target.id, slug: target.slug, name: target.name }, mergedThreads },
    ip,
  });

  const updated = await findTagById(targetId);
  if (!updated) throw notFound("标签不存在");
  return { mergedThreads, target: toTagItem(updated) };
}


/* ---------- 邀请码 ---------- */

export type InvitationStatus = "active" | "revoked" | "expired" | "used_up";

export interface InvitationItem {
  id: string;
  code: string;
  note: string | null;
  createdByHandle: string | null;
  createdAt: string;
  maxUses: number;
  usedCount: number;
  /** 还能用几次。maxUses = 0（不限次数）时为 null。 */
  remaining: number | null;
  expiresAt: string | null;
  revokedAt: string | null;
  status: InvitationStatus;
}

/** 邀请码状态由数据算出、不落库。 */
function toInvitationItem(row: InvitationRow): InvitationItem {
  const expired = row.expiresAt !== null && row.expiresAt.getTime() <= Date.now();
  const usedUp = row.maxUses > 0 && row.usedCount >= row.maxUses;
  const status: InvitationStatus = row.revokedAt
    ? "revoked"
    : expired
      ? "expired"
      : usedUp
        ? "used_up"
        : "active";

  return {
    id: row.id,
    code: row.code,
    note: row.note,
    createdByHandle: row.createdByHandle,
    createdAt: row.createdAt.toISOString(),
    maxUses: row.maxUses,
    usedCount: row.usedCount,
    remaining: row.maxUses === 0 ? null : Math.max(row.maxUses - row.usedCount, 0),
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    status,
  };
}

export async function getInvitations(actor: SessionUser): Promise<{ invitations: InvitationItem[] }> {
  // 邀请码归在 admin:users 权限下，它决定「谁能进来」。
  await assertAdminPrivilege(actor, "admin:users");
  const rows = await listInvitations();
  return { invitations: rows.map(toInvitationItem) };
}

export async function createInvitation(
  actor: SessionUser,
  input: { note?: string; maxUses?: number; expiresInDays?: number | null },
  ip: string | null,
): Promise<{ invitation: InvitationItem }> {
  await assertAdminPrivilege(actor, "admin:users");

  const code = generateInvitationCode();
  const expiresAt =
    input.expiresInDays && input.expiresInDays > 0
      ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

  const row = await insertInvitation({
    code,
    note: input.note ?? null,
    createdBy: actor.id,
    createdByHandle: actor.handle,
    maxUses: input.maxUses ?? 1,
    expiresAt,
  });

  // 审计里存码本身：事后要查「这张码是谁发的」时，没有码就只能翻时间。
  await writeAudit({
    actorId: actor.id,
    action: "invitation.create",
    targetType: "invitation",
    targetId: row.id,
    after: { code, maxUses: row.maxUses, expiresAt },
    ip,
  });

  return { invitation: toInvitationItem(row) };
}

export async function revokeInvitationCode(
  actor: SessionUser,
  id: string,
  ip: string | null,
): Promise<{ id: string }> {
  await assertAdminPrivilege(actor, "admin:users");

  const row = await findInvitationById(id);
  if (!row) throw notFound("邀请码不存在");
  if (row.revokedAt) throw validationFailed("这张邀请码已经作废了");

  await revokeInvitation(id);
  await writeAudit({
    actorId: actor.id,
    action: "invitation.revoke",
    targetType: "invitation",
    targetId: id,
    before: { code: row.code, usedCount: row.usedCount, maxUses: row.maxUses },
    ip,
  });

  return { id };
}

/** 板块版主只在该板块生效，账号角色仍是 member；候选人排除已在名单者并支持搜索。 */
export interface BoardModeratorPayload {
  moderators: BoardModeratorItem[];
  candidates: GrantableUser[];
}

export async function getBoardModerators(
  actor: SessionUser,
  boardId: string,
  query = "",
): Promise<BoardModeratorPayload> {
  await assertAdminPrivilege(actor, "admin:boards");
  const board = await findBoardByIdAdmin(boardId);
  if (!board) throw notFound("板块不存在");

  const moderators = await listBoardModerators(boardId);
  const taken = new Set(moderators.map((item) => item.id));
  // 候选人用成员搜索而非 listGrantableUsers：板块版主常要从普通成员里挑。
  const candidates = (
    await listUsers({ query: query || undefined, offset: 0, limit: 20 })
  ).rows
    .filter((item) => !taken.has(item.id))
    .map((item) => ({ id: item.id, handle: item.handle, displayName: item.displayName, role: item.role }));

  return { moderators, candidates };
}

export async function setBoardModerators(
  actor: SessionUser,
  boardId: string,
  userIds: string[],
  ip: string | null,
): Promise<{ moderators: BoardModeratorItem[] }> {
  await assertAdminPrivilege(actor, "admin:boards");
  const board = await findBoardByIdAdmin(boardId);
  if (!board) throw notFound("板块不存在");

  const unique = Array.from(new Set(userIds));
  for (const userId of unique) {
    const row = await findUserForGrant(userId);
    if (!row) {
      throw validationFailed("名单里有个成员不存在", [
        { field: "userIds", message: "刷新页面后重试" },
      ]);
    }
    if (row.status === "deleted") {
      throw validationFailed("已注销的账号不能被指定为版主", [
        { field: "userIds", message: row.handle + " 已经注销了" },
      ]);
    }
  }

  const before = await listBoardModerators(boardId);
  await replaceBoardModerators(boardId, unique, actor.id);
  const after = await listBoardModerators(boardId);

  await writeAudit({
    actorId: actor.id,
    action: "board.moderators",
    targetType: "board",
    targetId: boardId,
    before: { moderators: before.map((item) => item.handle) },
    after: { moderators: after.map((item) => item.handle) },
    ip,
  });

  return { moderators: after };
}
/** 审计日志路径不登记在 privilegeForPath，只认 admin:privileges，service 再判一次作纵深防御。 */
const AUDIT_TARGET_ID = "00000000-0000-0000-0000-000000000000";

async function assertSiteAdmin(actor: SessionUser): Promise<void> {
  // 「管理员」= 勾了 admin:privileges 的那一档人，这里再判一次作纵深防御。
  if (!(await hasGrant(actor.id, "admin:privileges"))) {
    throw forbidden("只有管理员可以管理审计日志");
  }
}

export interface AuditOverviewPayload {
  total: number;
  /** 按当前保留天数，下一次清理会删掉多少条。 */
  purgeable: number;
  oldest: string | null;
  retentionDays: number;
  /** 清理截止时间：早于它的会被删。 */
  cutoff: string;
}

export async function getAuditOverview(actor: SessionUser): Promise<AuditOverviewPayload> {
  await assertSiteAdmin(actor);

  const settings = await getSettings();
  const cutoff = new Date(Date.now() - settings.auditRetentionDays * 24 * 60 * 60 * 1000);
  const overview = await auditOverview(cutoff);

  return {
    total: overview.total,
    purgeable: overview.purgeable,
    oldest: overview.oldest ? overview.oldest.toISOString() : null,
    retentionDays: settings.auditRetentionDays,
    cutoff: cutoff.toISOString(),
  };
}

/** 删完必须写一条 audit.prune 审计记录。 */
export async function pruneAudit(
  actor: SessionUser,
  ip: string | null,
): Promise<{ deleted: number; cutoff: string }> {
  await assertSiteAdmin(actor);

  const settings = await getSettings();
  const cutoff = new Date(Date.now() - settings.auditRetentionDays * 24 * 60 * 60 * 1000);
  const deleted = await pruneAuditLogs(cutoff);

  await writeAudit({
    actorId: actor.id,
    action: "audit.prune",
    targetType: "audit",
    targetId: AUDIT_TARGET_ID,
    before: { cutoff: cutoff.toISOString(), retentionDays: settings.auditRetentionDays },
    after: { deleted },
    ip,
  });

  return { deleted, cutoff: cutoff.toISOString() };
}
