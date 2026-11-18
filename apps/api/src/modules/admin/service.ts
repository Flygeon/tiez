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

/**
 * 管理后台的业务逻辑。
 *
 * **只有 admin 能进**。moderator 管内容，admin 管结构与角色 ——
 * 这两条线要分开：一个能禁言的人不该同时能改角色。
 */

export type Role = "member" | "veteran" | "moderator" | "admin";

/**
 * 判定能不能做某件后台的事。
 *
 * 现在走权限表而不是 role === "admin"：权限清单与路由映射都在 privileges.ts，
 * 这里只是按「这个函数属于哪一块」点名要哪个权限。
 */

/* ---------- 用户管理 ---------- */

export interface UserListItem {
  id: string;
  handle: string;
  displayName: string;
  email: string;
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

  // 不传状态时默认隐藏已注销账号（含软删除后腾出的 xxx_del_ 记录），
  // 想查它们就显式选「已注销」：把注销记录混在日常列表里只会带来误操作。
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

  /**
   * 不能改自己的角色。
   *
   * 一个手滑把自己降成 member 的管理员，需要另一个管理员来救 ——
   * 而如果他是唯一的管理员，这个站就再也进不去后台了。
   */
  if (targetId === actor.id) {
    throw validationFailed("不能修改自己的角色");
  }

  /**
   * 不能把最后一个管理员降级。
   *
   * 这和「不能停用自己」是同一条规则的两种表现：站点必须始终至少有一个
   * 能进后台的人，否则管理功能等于自毁。
   */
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

/**
 * 板块 slug 规则。
 *
 * 它出现在 URL（/b/:slug）里，所以只允许小写字母数字与连字符。
 * 与条目的 slug 规则一致 —— 同一类东西用同一套规则，省得记两套。
 */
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

  /**
   * slug 不可改。
   *
   * 它已经出现在 URL、外部链接与可能的 [[链接]] 里；改 slug 等于让所有
   * 指向这个板块的地址失效。要换 slug 应该新建板块再迁移内容。
   */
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

/**
 * 后台里的禁言 / 解禁。
 *
 * 与治理台共用同一张 users.status 与同一批审计动作：
 * 「谁能禁言」在治理台是角色、在后台是 admin:users 权限，但**结果必须是同一件事**，
 * 否则同一个账号在两处显示成两种状态，当事人自己也会收到两份不同的解释。
 */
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

/**
 * 后台里的删除账号。
 *
 * 物理删除还是软删除由数据自己决定（见 moderation/service.ts 的 deleteUserAccount），
 * 这里只多做两件事：先按 admin:users 判权限，再把返回结果原样交给前端显示。
 * 删除本身仍然只允许 role = admin —— 维护者能禁言，但不该能抹掉一个账号。
 */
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

/**
 * 后台里的重置密码。
 *
 * 这个项目没有邮件设施，也就没有「点邮件里的链接自己设新密码」这条路，
 * 于是只能由管理员现场生成一串临时密码、一次性显示给操作者，由他转交给本人。
 * 因此返回值里的明文密码**不会**进审计日志：日志是长期留存的东西，
 * 里面留一份别人的可用密码，等于把一次性的临时凭证变成永久凭证。
 *
 * 重置后踢掉该账号全部会话 —— 旧密码之所以要重置，往往正是因为
 * 「有人知道它」，那个人的会话不能因为它不知道新密码就继续有效。
 */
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

/**
 * 删板块。
 *
 * **只允许删空板块**。有主题的板块不给删，也不做「连主题一起删」——
 * 那是一次不可逆的批量删除，而用户在后台点的是一个标着「删除板块」的按钮，
 * 他不会预料到几百篇主题跟着消失。要腾位置就把主题移走或归档，
 * 这两件事都有独立的入口，也都有独立的风险提示。
 */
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

/**
 * 改名 / 改 slug。
 *
 * slug 可以改，与板块 slug 的处理不同：标签 slug 是用户打出来的词，
 * 而实际上「整理标签」最常做的事就是修错别字（`vue3` / `vue-3` / `Vue3` 归一）。
 * 板块 slug 出现在路径与外部链接里，标签只出现在筛选参数里，改错的代价小得多。
 *
 * 唯一索引冲突翻成 409：两个标签撞成同一个 slug 是用户可预期的事故，不是 500。
 */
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

/**
 * 合并标签：把 source 上挂的主题全部移交 target，然后删掉 source。
 *
 * 这是唯一能真正「减少标签数量」的操作 —— 改名只是换皮，同义标签（
 * `前端` / `frontend`）会永远并排存在。合并不可撤销，所以审计里记下
 * 来源与目标的完整快照，事后能查出「这个标签是被谁并到哪去了」。
 */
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

/**
 * 状态由数据算出来，不落库。
 *
 * 落一个 status 列就要有人负责在过期那一刻把它改掉 ——
 * 那个「有人」最终会是没人，于是列表里全是显示「有效」的死码。
 */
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
  // 邀请码归在 admin:users 这一扇门里：它决定「谁能进来」，
  // 与成员管理是同一件事的两头。再开一扇门只会让授权表越来越长。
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

/**
 * 板块版主名单。
 *
 * 候选人是「除已在名单里的人之外的可选成员」，支持按关键词搜 ——
 * 站点一大，靠一页列表翻人是不可用的。
 *
 * 文案里的「版主」不是角色：它只在这个板块里生效，账号的角色仍然是 member。
 * 想给全站权限，那要改角色，是另一扇门（admin:users）。
 */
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
  // 候选人用成员搜索而不是 listGrantableUsers：后者只给「维护者/管理员或已授过后台权限的人」，
  // 而板块版主恰恰常常要从普通成员里挑 —— 用那份策展名单会让候选框看起来是空的。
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
/**
 * 审计日志的保留与清理。
 *
 * 这一块**不放进后台权限表**：审计日志记录的是所有人的操作，包括那些被授予了
 * admin:* 单项权限的人。让「能禁言」顺带变成「能抹掉禁言记录」，那整套留痕
 * 就没有意义了。所以路径 /api/admin/audit 故意不登记在 privilegeForPath 里，
 * 由 preHandler 落到「仅 role = admin」，这里再判一次是纵深防御。
 */
const AUDIT_TARGET_ID = "00000000-0000-0000-0000-000000000000";

async function assertSiteAdmin(actor: SessionUser): Promise<void> {
  // 角色升级成权限组之后，「管理员」= 勾了 admin:privileges 的那一档人。
  // 这里再判一次是因为 preHandler 只保证「路由登记过」，纵深防御仍然要留。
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

/**
 * 真的删。删完写一条 audit.prune ——
 * 「谁在什么时候抹掉了哪一段日志」本身是最该被记住的一条。
 */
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
