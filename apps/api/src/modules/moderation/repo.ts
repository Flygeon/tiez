import { and, desc, eq, lt, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { auditLogs, notifications, posts, reports, threads, users } from "../../db/schema.ts";

/** 治理数据层：处置写审计、结果回告举报人、举报只改 status 不删行。 */

export interface ReportRow {
  id: string;
  reason: string;
  detail: string | null;
  status: "open" | "accepted" | "rejected";
  createdAt: Date;
  handledAt: Date | null;
  resolution: string | null;
  reporterHandle: string;
  reporterDisplayName: string;
  handlerHandle: string | null;
  postId: string | null;
  postFloor: number | null;
  threadId: string | null;
  threadTitle: string | null;
  threadNumber: number | null;
}

export async function listReports(options: {
  status?: "open" | "accepted" | "rejected";
  after?: { key: string; id: string };
  limit: number;
}): Promise<{ rows: ReportRow[]; nextCursor: { key: string; id: string } | null }> {
  const conditions: SQL[] = [];
  if (options.status) conditions.push(eq(reports.status, options.status));
  if (options.after) {
    const cursorTime = new Date(options.after.key);
    const tie = and(eq(reports.createdAt, cursorTime), lt(reports.id, options.after.id))!;
    conditions.push(or(lt(reports.createdAt, cursorTime), tie) as SQL);
  }

  const rows = await db
    .select({
      id: reports.id,
      reason: reports.reason,
      detail: reports.detail,
      status: reports.status,
      createdAt: reports.createdAt,
      handledAt: reports.handledAt,
      resolution: reports.resolution,
      reporterHandle: users.handle,
      reporterDisplayName: users.displayName,
      handlerHandle: sql<string | null>`(select handle from users where users.id = ${reports.handledBy})`,
      postId: reports.postId,
      postFloor: sql<number | null>`(select floor from posts where posts.id = ${reports.postId})`,
      threadId: reports.threadId,
      threadTitle: sql<string | null>`(select title from threads where threads.id = coalesce(${reports.threadId}, (select thread_id from posts where posts.id = ${reports.postId})))`,
      threadNumber: sql<number | null>`(select number from threads where threads.id = coalesce(${reports.threadId}, (select thread_id from posts where posts.id = ${reports.postId})))`,
    })
    .from(reports)
    .innerJoin(users, eq(reports.reporterId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    // 待处理的排在最前：队列的价值是「先看没人管的」。
    .orderBy(desc(sql`${reports.status} = ${'open'}`), desc(reports.createdAt), desc(reports.id))
    .limit(options.limit + 1);

  const hasMore = rows.length > options.limit;
  const page = hasMore ? rows.slice(0, options.limit) : rows;
  const last = page[page.length - 1];
  return {
    rows: page,
    nextCursor: hasMore && last ? { key: last.createdAt.toISOString(), id: last.id } : null,
  };
}

export async function insertReport(input: {
  reporterId: string;
  postId: string | null;
  threadId: string | null;
  reason: string;
  detail: string | null;
}): Promise<string> {
  const rows = await db.insert(reports).values(input).returning({ id: reports.id });
  const row = rows[0];
  if (!row) throw new Error("插入举报后没有返回行");
  return row.id;
}

export async function findReport(id: string): Promise<{
  id: string;
  status: "open" | "accepted" | "rejected";
  reporterId: string;
  postId: string | null;
  threadId: string | null;
} | null> {
  const rows = await db
    .select({
      id: reports.id,
      status: reports.status,
      reporterId: reports.reporterId,
      postId: reports.postId,
      threadId: reports.threadId,
    })
    .from(reports)
    .where(eq(reports.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function resolveReport(
  id: string,
  status: "accepted" | "rejected",
  resolution: string | null,
  handlerId: string,
): Promise<void> {
  await db
    .update(reports)
    .set({ status, resolution, handledBy: handlerId, handledAt: new Date() })
    .where(eq(reports.id, id));
}

export async function setPostState(
  postId: string,
  state: "visible" | "hidden" | "deleted",
): Promise<void> {
  await db.update(posts).set({ state }).where(eq(posts.id, postId));
}

export async function findPostState(postId: string): Promise<{
  state: "visible" | "hidden" | "deleted";
  threadId: string;
  floor: number;
  authorId: string;
} | null> {
  const rows = await db
    .select({
      state: posts.state,
      threadId: posts.threadId,
      floor: posts.floor,
      authorId: posts.authorId,
    })
    .from(posts)
    .where(eq(posts.id, postId))
    .limit(1);
  return rows[0] ?? null;
}

/** 主题作者与状态；楼层经 thread_id 反查，直接举报主题时只有主题 id。 */
export async function findThreadAuthor(
  threadId: string,
): Promise<{ authorId: string } | null> {
  const rows = await db
    .select({ authorId: threads.authorId })
    .from(threads)
    .where(eq(threads.id, threadId))
    .limit(1);
  return rows[0] ?? null;
}

export async function setUserStatus(
  userId: string,
  status: "active" | "suspended" | "deleted",
): Promise<void> {
  await db.update(users).set({ status }).where(eq(users.id, userId));
}

/** 软删除账号：状态置 deleted 并腾出唯一键，物理删除不可用因审计与 restrict 外键。 */
export async function softDeleteUser(userId: string): Promise<void> {
  await db.execute(sql`
    update users
    set status = 'deleted',
        handle = handle || '_del_' || extract(epoch from now())::bigint,
        email = email || '_del_' || extract(epoch from now())::bigint
    where id = ${userId} and status <> 'deleted'
  `);
}

/** 审计痕迹数要同时算 actor_id 与 target_id，只看前者会让被改角色的账号漏判。 */
export async function countAuditTrail(userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(
      or(eq(auditLogs.actorId, userId), and(eq(auditLogs.targetType, "user"), eq(auditLogs.targetId, userId))),
    );
  return row?.count ?? 0;
}

/** 物理删除账号：调用方须先确认 countAuditTrail 为 0，否则外键会直接拒绝。 */
export async function hardDeleteUser(userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    // 内容先清：posts.author_id 与 threads.author_id 都是 restrict。
    await tx.execute(sql`delete from posts where author_id = ${userId}`);
    await tx.execute(sql`delete from threads where author_id = ${userId}`);
    await tx.execute(sql`delete from reactions where user_id = ${userId}`);
    await tx.execute(sql`delete from subscriptions where user_id = ${userId}`);
    await tx.execute(sql`delete from notifications where user_id = ${userId}`);
    await tx.delete(users).where(eq(users.id, userId));
  });
}

export async function findUserStatus(userId: string): Promise<{
  status: "active" | "suspended" | "deleted";
  handle: string;
} | null> {
  const rows = await db
    .select({ status: users.status, handle: users.handle })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return rows[0] ?? null;
}

export interface AuditInput {
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

export async function writeAudit(input: AuditInput): Promise<void> {
  await db.insert(auditLogs).values({
    actorId: input.actorId,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    before: (input.before ?? null) as never,
    after: (input.after ?? null) as never,
    ip: input.ip ?? null,
  });
}

export interface AuditRow {
  id: number;
  action: string;
  targetType: string;
  targetId: string;
  before: unknown;
  after: unknown;
  createdAt: Date;
  actorHandle: string | null;
}

export async function listAudit(options: {
  after?: { key: string; id: string };
  limit: number;
  /** 操作者 handle，大小写不敏感精确匹配 */
  actor?: string;
  /** 动作名包含该串，如 post / user.suspend */
  action?: string;
}): Promise<{ rows: AuditRow[]; nextCursor: { key: string; id: string } | null }> {
  const conditions: SQL[] = [];
  if (options.actor) conditions.push(sql`lower(${users.handle}) = lower(${options.actor})`);
  if (options.action) {
    conditions.push(sql`${auditLogs.action} ilike ${"%" + options.action.replace(/[%_\\]/g, "\\$&") + "%"}`);
  }
  if (options.after) {
    const cursorTime = new Date(options.after.key);
    const cursorId = Number(options.after.id);
    // 审计日志主键是 bigserial，断点用 (created_at, id) 复合比较。
    const tie = and(eq(auditLogs.createdAt, cursorTime), lt(auditLogs.id, cursorId))!;
    conditions.push(or(lt(auditLogs.createdAt, cursorTime), tie) as SQL);
  }

  const rows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      targetType: auditLogs.targetType,
      targetId: auditLogs.targetId,
      before: auditLogs.before,
      after: auditLogs.after,
      createdAt: auditLogs.createdAt,
      actorHandle: users.handle,
    })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.actorId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(options.limit + 1);

  const hasMore = rows.length > options.limit;
  const page = hasMore ? rows.slice(0, options.limit) : rows;
  const last = page[page.length - 1];
  return {
    rows: page,
    nextCursor: hasMore && last ? { key: last.createdAt.toISOString(), id: String(last.id) } : null,
  };
}

/** 举报处置结果回告举报人。 */
export async function notifyReportResolved(input: {
  reporterId: string;
  actorId: string;
  threadId: string | null;
  postId: string | null;
}): Promise<void> {
  await db.insert(notifications).values({
    userId: input.reporterId,
    actorId: input.actorId,
    kind: "moderation",
    threadId: input.threadId,
    postId: input.postId,
  });
}