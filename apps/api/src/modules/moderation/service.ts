import { clampLimit, decodeCursor, encodeCursor } from "../../lib/cursor.ts";
import { conflict, forbidden, notFound, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { findThreadForWrite } from "../post/repo.ts";
import { assertCanModerateBoard } from "./scope.ts";
import { hasGrant } from "../admin/privileges-repo.ts";
import {
  countAuditTrail,
  findPostState,
  findReport,
  findThreadAuthor,
  findUserStatus,
  hardDeleteUser,
  insertReport,
  listAudit,
  listReports,
  notifyReportResolved,
  resolveReport,
  setPostState,
  setUserStatus,
  softDeleteUser,
  writeAudit,
} from "./repo.ts";

/** 治理业务逻辑；凡改动他人内容的动作都必须写审计日志。 */

/** 判断唯一约束冲突只看 code 23505；drizzle 把真 code 包在 error.cause 里。 */
function isUniqueViolation(error: unknown): boolean {
  // 递归找 cause 链：包装层数是库内部细节，写死两层会随升级失效。
  let current: unknown = error;
  for (let depth = 0; current !== null && current !== undefined && depth < 8; depth += 1) {
    if (typeof current === "object" && "code" in current) {
      if ((current as { code?: unknown }).code === "23505") return true;
    }
    current =
      typeof current === "object" && current !== null && "cause" in current
        ? (current as { cause?: unknown }).cause
        : undefined;
  }
  return false;
}

async function assertModerator(user: SessionUser): Promise<void> {
  if (await hasGrant(user.id, "moderate")) return;
  throw forbidden("需要维护者权限");
}

export interface ReportItem {
  id: string;
  reason: string;
  detail: string | null;
  status: "open" | "accepted" | "rejected";
  createdAt: string;
  handledAt: string | null;
  resolution: string | null;
  reporter: { handle: string; displayName: string };
  handler: { handle: string } | null;
  post: { id: string; floor: number } | null;
  thread: { id: string; number: number; title: string } | null;
}

export async function getReportQueue(
  user: SessionUser,
  params: { status?: string; cursor?: string; limit?: string },
): Promise<{ reports: ReportItem[]; nextCursor: string | null }> {
  await assertModerator(user);

  const status =
    params.status === "open" || params.status === "accepted" || params.status === "rejected"
      ? params.status
      : undefined;
  const limit = clampLimit(params.limit);
  let after: { key: string; id: string } | undefined;
  if (params.cursor) after = decodeCursor(params.cursor);

  const { rows, nextCursor } = await listReports({ status, after, limit });
  return {
    reports: rows.map((row) => ({
      id: row.id,
      reason: row.reason,
      detail: row.detail,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      handledAt: row.handledAt ? row.handledAt.toISOString() : null,
      resolution: row.resolution,
      reporter: { handle: row.reporterHandle, displayName: row.reporterDisplayName },
      handler: row.handlerHandle ? { handle: row.handlerHandle } : null,
      post: row.postId && row.postFloor !== null ? { id: row.postId, floor: row.postFloor } : null,
      thread:
        row.threadId && row.threadTitle && row.threadNumber !== null
          ? { id: row.threadId, number: row.threadNumber, title: row.threadTitle }
          : row.postId && row.threadTitle && row.threadNumber !== null
            ? { id: "", number: row.threadNumber, title: row.threadTitle }
            : null,
    })),
    nextCursor: nextCursor ? encodeCursor(nextCursor) : null,
  };
}

/** 举报理由用固定词表以便分诊统计，补充说明写 detail。 */
export const REPORT_REASONS = ["垃圾广告", "辱骂攻击", "离题内容", "其它"] as const;

export type ReportReason = (typeof REPORT_REASONS)[number];

export async function createReport(
  user: SessionUser,
  input: { postId?: string | null; threadId?: string | null; reason: string; detail?: string },
  ip: string | null,
): Promise<{ id: string }> {
  const postId = input.postId ?? null;
  const threadId = input.threadId ?? null;

  // 至少给一个目标，否则队列里会挂着一条无法处置的举报。
  if (!postId && !threadId) {
    throw validationFailed("举报必须指向一个楼层或一个主题");
  }

  if (!(REPORT_REASONS as readonly string[]).includes(input.reason)) {
    throw validationFailed("举报理由不在可选范围内");
  }

  /** 举报自己的内容只会给队列加噪音。 */
  if (postId) {
    const post = await findPostState(postId);
    if (!post) throw notFound("被举报的楼层不存在");
    if (post.authorId === user.id) {
      throw validationFailed("不能举报自己的楼层");
    }
  }

  if (threadId) {
    const thread = await findThreadAuthor(threadId);
    if (!thread) throw notFound("被举报的主题不存在");
    if (thread.authorId === user.id) {
      throw validationFailed("不能举报自己的主题");
    }
  }

  /** 重复 open 举报撞唯一索引报 23505，翻成 409 而不是服务器故障。 */
  let id: string;
  try {
    id = await insertReport({
      reporterId: user.id,
      postId,
      threadId,
      reason: input.reason,
      detail: input.detail ?? null,
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict("你已经举报过这个内容，等待处理即可");
    }
    throw error;
  }

  await writeAudit({
    actorId: user.id,
    action: "report.create",
    targetType: postId ? "post" : "thread",
    targetId: (postId ?? threadId)! ,
    after: { reportId: id, reason: input.reason },
    ip,
  });

  return { id };
}

export async function resolveReportById(
  user: SessionUser,
  reportId: string,
  input: { status: "accepted" | "rejected"; resolution?: string },
  ip: string | null,
): Promise<void> {
  await assertModerator(user);

  const report = await findReport(reportId);
  if (!report) throw notFound("举报不存在");
  if (report.status !== "open") {
    throw validationFailed("这条举报已经处理过了");
  }

  await resolveReport(reportId, input.status, input.resolution ?? null, user.id);

  await writeAudit({
    actorId: user.id,
    action: "report.resolve",
    targetType: "report",
    targetId: reportId,
    before: { status: report.status },
    after: { status: input.status, resolution: input.resolution ?? null },
    ip,
  });

  // 回告举报人。失败不影响处置结果——处置本身已经落库并写进审计了。
  try {
    await notifyReportResolved({
      reporterId: report.reporterId,
      actorId: user.id,
      threadId: report.threadId,
      postId: report.postId,
    });
  } catch {
    // 通知是附带动作，吞掉。
  }
}

export async function changePostVisibility(
  user: SessionUser,
  postId: string,
  state: "visible" | "hidden" | "deleted",
  ip: string | null,
): Promise<void> {
  const post = await findPostState(postId);
  if (!post) throw notFound("楼层不存在");

  // 板块版主只能处置自己板块里的楼层，这里得先查出主题落在哪个板块。
  const thread = await findThreadForWrite(post.threadId);
  if (!thread) throw notFound("主题不存在");
  await assertCanModerateBoard(user, thread.boardId);

  // 首楼不能单独隐藏：它是主题的正文，藏掉之后主题成了一句标题带一串回复。
  if (post.floor === 1) {
    throw validationFailed("首楼不能单独处置，请处置整个主题");
  }

  await setPostState(postId, state);
  await writeAudit({
    actorId: user.id,
    action: state === "visible" ? "post.restore" : "post.hide",
    targetType: "post",
    targetId: postId,
    before: { state: post.state },
    after: { state },
    ip,
  });
}

export async function changeUserSuspension(
  user: SessionUser,
  targetUserId: string,
  suspended: boolean,
  ip: string | null,
): Promise<{ status: "active" | "suspended" }> {
  await assertModerator(user);

  const target = await findUserStatus(targetUserId);
  if (!target) throw notFound("用户不存在");

  // 不能禁言自己：一个把自己锁在外面的维护者需要另一个维护者来救。
  if (targetUserId === user.id) {
    throw validationFailed("不能禁言自己");
  }

  const next = suspended ? "suspended" : "active";
  await setUserStatus(targetUserId, next);
  await writeAudit({
    actorId: user.id,
    action: suspended ? "user.suspend" : "user.unsuspend",
    targetType: "user",
    targetId: targetUserId,
    before: { status: target.status },
    after: { status: next },
    ip,
  });

  return { status: next };
}

/** 删除账号：无任何痕迹则物理删除，有痕迹只能软删除，由数据决定而非调用方开关。 */
export async function deleteUserAccount(
  actor: SessionUser,
  targetUserId: string,
  ip: string | null,
): Promise<{ mode: "hard" | "soft"; handle: string }> {
  // 删除账号不可逆，只认管理员身份，不认 admin:users 权限。
  if (actor.role !== "admin") throw forbidden("只有管理员可以删除账号");

  const target = await findUserStatus(targetUserId);
  if (!target) throw notFound("用户不存在");

  // 不能删自己：删完就没有人能恢复，而且这一个动作之后你自己也回不来。
  if (targetUserId === actor.id) {
    throw validationFailed("不能删除自己的账号");
  }

  const trail = await countAuditTrail(targetUserId);
  // 已软删除的账号可能仍被审计引用，统一走软删除避免外键错误。
  const mode = trail === 0 && target.status !== "deleted" ? "hard" : "soft";

  if (mode === "hard") {
    await hardDeleteUser(targetUserId);
  } else {
    await softDeleteUser(targetUserId);
  }

  await writeAudit({
    actorId: actor.id,
    action: mode === "hard" ? "user.delete.hard" : "user.delete.soft",
    targetType: "user",
    targetId: targetUserId,
    before: { status: target.status, handle: target.handle },
    after: { status: "deleted", mode },
    ip,
  });

  return { mode, handle: target.handle };
}

export interface AuditItem {
  id: number;
  action: string;
  targetType: string;
  targetId: string;
  before: unknown;
  after: unknown;
  createdAt: string;
  actor: { handle: string } | null;
}

export async function getAuditLog(
  user: SessionUser,
  params: { cursor?: string; limit?: string; actor?: string; action?: string },
): Promise<{ logs: AuditItem[]; nextCursor: string | null }> {
  await assertModerator(user);
  const limit = clampLimit(params.limit);
  let after: { key: string; id: string } | undefined;
  if (params.cursor) after = decodeCursor(params.cursor);

  const { rows, nextCursor } = await listAudit({
    after,
    limit,
    actor: params.actor?.trim().replace(/^@/, "") || undefined,
    action: params.action?.trim() || undefined,
  });
  return {
    logs: rows.map((row) => ({
      id: row.id,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      before: row.before,
      after: row.after,
      createdAt: row.createdAt.toISOString(),
      actor: row.actorHandle ? { handle: row.actorHandle } : null,
    })),
    nextCursor: nextCursor ? encodeCursor(nextCursor) : null,
  };
}