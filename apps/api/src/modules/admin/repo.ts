import { and, asc, desc, eq, ilike, lt, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { auditLogs, boards, tags, threadTags, threads, users } from "../../db/schema.ts";

/** 管理后台数据层（admin 专属），与治理分开：权限、频率、可逆性都不同。 */

export interface AdminUserRow {
  id: string;
  /** 会员编号，注册顺序，从 1 开始。 */
  memberNo: number;
  handle: string;
  displayName: string;
  email: string | null;
  role: "member" | "veteran" | "moderator" | "admin";
  status: "active" | "suspended" | "deleted";
  trustLevel: number;
  createdAt: Date;
  lastSeenAt: Date | null;
  threadCount: number;
  postCount: number;
}

export async function listUsers(options: {
  query?: string;
  role?: "member" | "veteran" | "moderator" | "admin";
  /** 不传时默认排除已注销账号。 */
  status?: "active" | "suspended" | "deleted";
  offset: number;
  limit: number;
}): Promise<{ rows: AdminUserRow[]; total: number }> {
  const conditions: SQL[] = [];

  /** 默认排除已注销账号，否则列表堆满 xxx_del_ 记录还会被误操作；显式传 status="deleted" 才查。 */
  if (options.status) {
    conditions.push(eq(users.status, options.status));
  } else {
    conditions.push(sql`${users.status} <> 'deleted'`);
  }

  if (options.role) conditions.push(eq(users.role, options.role));
  if (options.query) {
    const like = `%${options.query}%`;
    conditions.push(or(ilike(users.handle, like), ilike(users.displayName, like)) as SQL);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const rows = await db
    .select({
      id: users.id,
      memberNo: users.memberNo,
      handle: users.handle,
      displayName: users.displayName,
      email: users.email,
      role: users.role,
      status: users.status,
      trustLevel: users.trustLevel,
      createdAt: users.createdAt,
      lastSeenAt: users.lastSeenAt,
      // 子查询里必须写 fully-qualified 的 users."id"：裸 "id" 会被解析成 threads.id。
      threadCount: sql<number>`(select count(*)::int from threads where threads.author_id = users."id")`,
      postCount: sql<number>`(select count(*)::int from posts where posts.author_id = users."id")`,
    })
    .from(users)
    .where(where)
    .orderBy(desc(users.createdAt))
    .offset(options.offset)
    .limit(options.limit);

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(where);

  return { rows, total: countRow?.count ?? 0 };
}

export async function updateUserRole(
  userId: string,
  role: "member" | "veteran" | "moderator" | "admin",
): Promise<void> {
  await db.update(users).set({ role, updatedAt: new Date() }).where(eq(users.id, userId));
}

export async function findUserBrief(userId: string): Promise<{
  id: string;
  handle: string;
  role: "member" | "veteran" | "moderator" | "admin";
} | null> {
  const rows = await db
    .select({ id: users.id, handle: users.handle, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return rows[0] ?? null;
}

/*** 有多少个 admin。用来拒绝「把最后一个管理员降级」。 */
export async function countAdmins(): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.status, "active")));
  return row?.count ?? 0;
}

export interface AdminBoardRow {
  id: string;
  slug: string;
  name: string;
  summary: string | null;
  position: number;
  threadCount: number;
}

export async function listBoardsAdmin(): Promise<AdminBoardRow[]> {
  return db
    .select({
      id: boards.id,
      slug: boards.slug,
      name: boards.name,
      summary: boards.summary,
      position: boards.position,
      threadCount: sql<number>`(select count(*)::int from threads where threads.board_id = boards."id")`,
    })
    .from(boards)
    .orderBy(boards.position, boards.slug);
}

export async function createBoard(input: {
  slug: string;
  name: string;
  summary: string | null;
  position: number;
}): Promise<{ id: string; slug: string }> {
  const rows = await db
    .insert(boards)
    .values(input)
    .returning({ id: boards.id, slug: boards.slug });
  const row = rows[0];
  if (!row) throw new Error("建板块后没有返回行");
  return row;
}

export async function updateBoard(
  id: string,
  patch: { name?: string; summary?: string | null; position?: number },
): Promise<void> {
  await db.update(boards).set(patch).where(eq(boards.id, id));
}

export async function findBoardByIdAdmin(id: string): Promise<AdminBoardRow | null> {
  const rows = await db
    .select({
      id: boards.id,
      slug: boards.slug,
      name: boards.name,
      summary: boards.summary,
      position: boards.position,
      threadCount: sql<number>`(select count(*)::int from threads where threads.board_id = boards."id")`,
    })
    .from(boards)
    .where(eq(boards.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function countThreadsInBoard(boardId: string): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(threads)
    .where(eq(threads.boardId, boardId));
  return rows[0]?.n ?? 0;
}

/** 删板块前必须确认板块为空：threads.board_id 是 restrict，非空会抛 23503 变 500。 */
export async function deleteBoardRow(id: string): Promise<void> {
  await db.delete(boards).where(eq(boards.id, id));
}

/* ---------- 标签整理 ---------- */

export interface AdminTagRow {
  id: string;
  slug: string;
  name: string;
  usageCount: number;
}

/** 标签列表按使用次数倒序，一个标签的价值就是有多少主题在用。 */
export async function listTagsAdmin(query: string, limit = 200): Promise<AdminTagRow[]> {
  const base = db
    .select({
      id: tags.id,
      slug: tags.slug,
      name: tags.name,
      usageCount: tags.usageCount,
    })
    .from(tags);

  if (query.length > 0) {
    const like = "%" + query + "%";
    return base
      .where(or(ilike(tags.name, like), ilike(tags.slug, like)))
      .orderBy(desc(tags.usageCount), asc(tags.name))
      .limit(limit);
  }

  return base.orderBy(desc(tags.usageCount), asc(tags.name)).limit(limit);
}

export async function findTagById(id: string): Promise<AdminTagRow | null> {
  const rows = await db
    .select({
      id: tags.id,
      slug: tags.slug,
      name: tags.name,
      usageCount: tags.usageCount,
    })
    .from(tags)
    .where(eq(tags.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function updateTagRow(
  id: string,
  patch: { name?: string; slug?: string },
): Promise<void> {
  await db.update(tags).set(patch).where(eq(tags.id, id));
}

/** 某个标签挂在多少个主题上。合并前后都要用，所以单独成一个函数。 */
export async function countThreadsWithTag(tagId: string): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(threadTags)
    .where(eq(threadTags.tagId, tagId));
  return rows[0]?.n ?? 0;
}

/** 合并要先按 (thread, target) 插入并跳过重复再删 source，直接 update 会撞 thread_tags 唯一键。 */
export async function mergeTagRows(sourceId: string, targetId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const linked = await tx
      .select({ threadId: threadTags.threadId })
      .from(threadTags)
      .where(eq(threadTags.tagId, sourceId));

    if (linked.length > 0) {
      await tx
        .insert(threadTags)
        .values(linked.map((row) => ({ threadId: row.threadId, tagId: targetId })))
        .onConflictDoNothing();
    }

    await tx.delete(threadTags).where(eq(threadTags.tagId, sourceId));
    await tx.delete(tags).where(eq(tags.id, sourceId));
    await tx
      .update(tags)
      .set({
        usageCount: sql`(select count(*)::int from thread_tags where thread_tags.tag_id = ${tags.id})`,
      })
      .where(eq(tags.id, targetId));
  });
}

/** 审计概览：总条数、早于截止时间的条数、最早时间，清理前必须先看到会删多少条。 */
export interface AuditOverviewRow {
  total: number;
  purgeable: number;
  oldest: Date | null;
}

export async function auditOverview(cutoff: Date): Promise<AuditOverviewRow> {
  const result = await db.execute(sql`
    select count(*)::text as total,
           count(*) filter (where created_at < ${cutoff})::text as purgeable,
           min(created_at) as oldest
    from audit_logs
  `);
  const row = result.rows?.[0] as
    | { total?: string; purgeable?: string; oldest?: Date | string | null }
    | undefined;
  return {
    total: Number(row?.total ?? 0),
    purgeable: Number(row?.purgeable ?? 0),
    oldest: row?.oldest ? new Date(row.oldest) : null,
  };
}

/** 用 set local 让 tiez.audit_purge 只在事务内生效，不带 local 会留在连接池会话上。 */
export async function pruneAuditLogs(cutoff: Date): Promise<number> {
  return await db.transaction(async (tx) => {
    await tx.execute(sql`set local tiez.audit_purge = 'on'`);
    const deleted = await tx
      .delete(auditLogs)
      .where(lt(auditLogs.createdAt, cutoff))
      .returning({ id: auditLogs.id });
    return deleted.length;
  });
}


