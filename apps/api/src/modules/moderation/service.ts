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

/**
 * 治理业务逻辑。
 *
 * 一条贯穿全文件的规则：**每个改动了别人内容的动作都要写审计日志**。
 * 理由不是合规洁癖——被处置的人会来问「为什么我的帖子没了」，
 * 而一个没有记录的治理系统只能用「我记得」来回答。
 */

/**
 * 判断一个错误是不是唯一约束冲突。
 *
 * 看 code 而不是解析 message：Postgres 的 23505 是稳定契约，
 * 错误文案会随语言与版本变。
 *
 * 注意 code 的位置：drizzle 把驱动错误包成 DrizzleQueryError，
 * 顶层的 code 是 undefined，真正的 23505 在 error.cause.code 上
 * （实测 keys = query,params,cause，cause 上有 code/constraint/detail）。
 * 只查顶层会让这个判断永远为假，重复举报照样 500。
 */
function isUniqueViolation(error: unknown): boolean {
  // 顺着 cause 链一路找：drizzle 0.45 实测是 DrizzleQueryError -> DatabaseError
  // 两层，但包装层数属于库的内部细节，递归找比写死两层稳。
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
  thread: { id: string; title: string } | null;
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
        row.threadId && row.threadTitle
          ? { id: row.threadId, title: row.threadTitle }
          : row.postId && row.threadTitle
            ? { id: "", title: row.threadTitle }
            : null,
    })),
    nextCursor: nextCursor ? encodeCursor(nextCursor) : null,
  };
}

/**
 * 举报理由的固定词表。
 *
 * 不做自由文本：队列里一屏要扫过十几条理由，「垃圾广告」「辱骂攻击」
 * 这种固定词才能一眼分流；自由文本会出现「广告」「打广告」「发广告」三种写法，
 * 想统计「这类问题有多少」时一条都对不上。真正要补充的话在 `detail` 里写。
 */
export const REPORT_REASONS = ["垃圾广告", "辱骂攻击", "离题内容", "其它"] as const;

export type ReportReason = (typeof REPORT_REASONS)[number];

export async function createReport(
  user: SessionUser,
  input: { postId?: string | null; threadId?: string | null; reason: string; detail?: string },
  ip: string | null,
): Promise<{ id: string }> {
  const postId = input.postId ?? null;
  const threadId = input.threadId ?? null;

  // 至少给一个目标。两个都不给等于一个无法处置的举报，
  // 队列里会永远挂着一条点不开的记录。
  if (!postId && !threadId) {
    throw validationFailed("举报必须指向一个楼层或一个主题");
  }

  if (!(REPORT_REASONS as readonly string[]).includes(input.reason)) {
    throw validationFailed("举报理由不在可选范围内");
  }

  /**
   * 举报自己的内容没有意义：自己本来就能编辑、删除自己的楼层。
   * 放进去只在队列里加一条噪音，而维护者要花时间去判断它是不是误操作。
   */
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

  /**
   * 重复举报不是服务器故障。
   *
   * 库里那条唯一索引（reports_open_unique_idx）会拦住同一目标上的第二条
   * open 举报，报出来是一条 23505。把它翻成 409 + 人话，用户才知道
   * 「你已经举报过了」而不是「服务器出错了」。
   */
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

/**
 * 删除账号。
 *
 * 两种删除，由数据本身决定用哪种，而不是让调用方选：
 *
 *   - **从未留下痕迹**（没有主题、楼层、审计记录）→ 物理删除。
 *     这类账号通常是误注册或测试号，留着只是噪音。
 *   - **有任何痕迹** → 软删除。
 *     这里没有第二种可能：审计表禁止 UPDATE/DELETE，外键是 restrict，
 *     物理删除会被数据库直接拒绝（实测报「audit_logs 只允许插入」）。
 *
 * 让「有没有痕迹」决定行为，而不是给调用方一个 hard: true 的开关 ——
 * 开关会被误用，而数据是判断的唯一可靠依据。
 */
export async function deleteUserAccount(
  actor: SessionUser,
  targetUserId: string,
  ip: string | null,
): Promise<{ mode: "hard" | "soft"; handle: string }> {
  // 删除是站点所有者动作：维护者能禁言，被授予 admin:users 的成员能管人，
  // 但抹掉一个账号不可逆，仍然只认管理员这个身份。
  if (actor.role !== "admin") throw forbidden("只有管理员可以删除账号");

  const target = await findUserStatus(targetUserId);
  if (!target) throw notFound("用户不存在");

  // 不能删自己：删完就没有人能恢复，而且这一个动作之后你自己也回不来。
  if (targetUserId === actor.id) {
    throw validationFailed("不能删除自己的账号");
  }

  const trail = await countAuditTrail(targetUserId);
  // 尚未软删除、且没有任何审计痕迹的账号才走物理删除。
  // 已软删除的账号可能仍被审计引用，统一走软删除路径避免外键错误。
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
  params: { cursor?: string; limit?: string },
): Promise<{ logs: AuditItem[]; nextCursor: string | null }> {
  await assertModerator(user);
  const limit = clampLimit(params.limit);
  let after: { key: string; id: string } | undefined;
  if (params.cursor) after = decodeCursor(params.cursor);

  const { rows, nextCursor } = await listAudit({ after, limit });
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