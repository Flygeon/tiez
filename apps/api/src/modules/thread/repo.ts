import { and, asc, desc, eq, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../../db/client.ts";
import { boards, posts, tags, threadTags, threads, users } from "../../db/schema.ts";

export interface ThreadListRow {
  id: string;
  title: string;
  /** 主题状态。前端要据此显示「已锁定」并决定维护者菜单里的文案。 */
  status: "open" | "locked" | "archived";
  /** 主题类型。前端据此显示类型徽标、决定「采纳答案」是否出现。 */
  kind: "discussion" | "question" | "announcement" | "poll";
  isPinned: boolean;
  isFeatured: boolean;
  isSolved: boolean;
  /** 被采纳楼层的 id；未解决时为 null。前端靠它标出「最佳答案」。 */
  solvedPostId: string | null;
  postCount: number;
  viewCount: number;
  lastPostedAt: Date;
  createdAt: Date;
  boardSlug: string;
  boardName: string;
  authorHandle: string;
  authorDisplayName: string;
  authorAvatarUrl: string | null;
  authorTitle: string | null;
}

export type ThreadSort = "recent" | "newest" | "most_replied";

/**
 * 排序定义集中在这里。每个排序都有自己的断点字段，
 * 游标必须带上「用的是哪个排序」——否则用户切换排序后旧游标会从错误位置继续。
 */
const SORT_SPECS = {
  recent: { column: threads.lastPostedAt, direction: "desc" as const },
  newest: { column: threads.createdAt, direction: "desc" as const },
  // 「回复最多」按回复数倒序，游标断点用 (postCount, id)。
  most_replied: { column: threads.postCount, direction: "desc" as const },
} satisfies Record<ThreadSort, { column: unknown; direction: "asc" | "desc" }>;

export interface ThreadQuery {
  boardSlug?: string;
  sort: ThreadSort;
  featuredOnly?: boolean;
  solvedOnly?: boolean;
  /** 游标断点。undefined 表示第一页。 */
  after?: { key: string; id: string };
  limit: number;
}

/**
 * 列出主题。
 *
 * 分页用「排序键 + id」的复合断点：
 *   where (sort_key, id) < (cursor_key, cursor_id)
 * 拆成 SQL 是 sort_key < cursor_key OR (sort_key = cursor_key AND id < cursor_id)。
 * 只用 sort_key 会漏掉同一时间戳的记录——种子数据里就有同秒创建的楼层。
 */
export async function listThreads(
  query: ThreadQuery,
): Promise<{ rows: ThreadListRow[]; nextCursor: { key: string; id: string } | null }> {
  const spec = SORT_SPECS[query.sort];
  const conditions: SQL[] = [
    sql`${threads.status} <> 'archived'`,
    // 软删除的主题在每一个出口上都必须消失：列表、详情、检索、feed。
    // 只在一个地方过滤，等于给别的入口留了一条读到它的路。
    sql`${threads.deletedAt} is null`,
  ];

  if (query.boardSlug) {
    conditions.push(sql`lower(${boards.slug}) = lower(${query.boardSlug})`);
  }
  if (query.featuredOnly) {
    conditions.push(sql`${threads.isFeatured} = true`);
  }
  if (query.solvedOnly) {
    conditions.push(sql`${threads.solvedPostId} is not null`);
  }
  if (query.after) {
    // 断点键的类型由排序决定：时间字段传 Date，计数传数字。
    // 用字符串直接比较时间会踩时区与格式的坑，所以统一转成真实类型。
    const isCountSort = query.sort === "most_replied";
    const cursorValue: Date | number = isCountSort ? Number(query.after.key) : new Date(query.after.key);
    if (isCountSort && !Number.isFinite(cursorValue as number)) {
      throw new Error("游标键与排序方式不匹配");
    }

    const tieBreak = and(eq(spec.column, cursorValue), lt(threads.id, query.after.id));
    conditions.push(or(lt(spec.column, cursorValue), tieBreak) as SQL);
  }

  const rows = await db
    .select({
      id: threads.id,
      title: threads.title,
      status: threads.status,
      kind: threads.kind,
      isPinned: threads.isPinned,
      isFeatured: threads.isFeatured,
      isSolved: sql<boolean>`${threads.solvedPostId} is not null`,
      solvedPostId: threads.solvedPostId,
      postCount: threads.postCount,
      viewCount: threads.viewCount,
      lastPostedAt: threads.lastPostedAt,
      createdAt: threads.createdAt,
      boardSlug: boards.slug,
      boardName: boards.name,
      authorHandle: users.handle,
      authorDisplayName: users.displayName,
      authorAvatarUrl: users.avatarUrl,
      authorTitle: sql<string | null>`(select name from titles where titles.id = users.title_id)`,
    })
    .from(threads)
    .innerJoin(boards, eq(threads.boardId, boards.id))
    .innerJoin(users, eq(threads.authorId, users.id))
    .where(and(...conditions))
    // 置顶永远在最前，与排序方式无关；这是论坛的通行约定。
    .orderBy(desc(threads.isPinned), desc(spec.column), desc(threads.id))
    .limit(query.limit + 1);

  // 多取一条用来判断「还有没有下一页」，返回前丢掉它。
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const last = page[page.length - 1];

  let nextCursor: { key: string; id: string } | null = null;
  if (hasMore && last) {
    const keyValue = query.sort === "most_replied" ? String(last.postCount) : last[query.sort === "newest" ? "createdAt" : "lastPostedAt"].toISOString();
    nextCursor = { key: keyValue, id: last.id };
  }

  return { rows: page, nextCursor };
}

/** 主题详情的基础信息（不含楼层）。 */
/** 详情页比列表多一个 boardId：板块版主的权限要按它算。 */
export interface ThreadDetailRow extends ThreadListRow {
  boardId: string;
}

export async function findThreadById(id: string): Promise<ThreadDetailRow | null> {
  const rows = await db
    .select({
      id: threads.id,
      boardId: threads.boardId,
      title: threads.title,
      status: threads.status,
      kind: threads.kind,
      isPinned: threads.isPinned,
      isFeatured: threads.isFeatured,
      isSolved: sql<boolean>`${threads.solvedPostId} is not null`,
      solvedPostId: threads.solvedPostId,
      postCount: threads.postCount,
      viewCount: threads.viewCount,
      lastPostedAt: threads.lastPostedAt,
      createdAt: threads.createdAt,
      boardSlug: boards.slug,
      boardName: boards.name,
      authorHandle: users.handle,
      authorDisplayName: users.displayName,
      authorAvatarUrl: users.avatarUrl,
      authorTitle: sql<string | null>`(select name from titles where titles.id = users.title_id)`,
    })
    .from(threads)
    .innerJoin(boards, eq(threads.boardId, boards.id))
    .innerJoin(users, eq(threads.authorId, users.id))
    .where(and(eq(threads.id, id), sql`${threads.deletedAt} is null`))
    .limit(1);

  return rows[0] ?? null;
}

export interface PostListRow {
  id: string;
  floor: number;
  bodyHtml: string;
  bodyText: string;
  state: "visible" | "hidden" | "deleted";
  isThreadAuthor: boolean;
  createdAt: Date;
  editedAt: Date | null;
  editCount: number;
  authorId: string;
  authorHandle: string;
  authorDisplayName: string;
  authorAvatarUrl: string | null;
  authorTitle: string | null;
  authorRole: string;
  authorTrustLevel: number;
  replyToId: string | null;
  replyToFloor: number | null;
  replyToHandle: string | null;
  quotePostId: string | null;
  quoteFloor: number | null;
  quoteHandle: string | null;
  quoteBodyText: string | null;
}

/**
 * 主题的楼层列表。
 *
 * 软删除的楼层仍然返回（state='deleted'），由前端渲染成占位——
 * 直接过滤掉会让楼层号出现空洞，读者会以为中间的内容丢了。
 */
export async function listPostsByThread(threadId: string, limit: number): Promise<PostListRow[]> {
  // 自连接用 drizzle 的 alias，而不是手写 SQL 表别名：
  // 手写字符串别名拿不到列级类型，floor / body_text 全要退回 unknown。
  const replyPost = alias(posts, "reply_post");
  const replyAuthor = alias(users, "reply_author");
  const quotePost = alias(posts, "quote_post");
  const quoteAuthor = alias(users, "quote_author");

  return db
    .select({
      id: posts.id,
      floor: posts.floor,
      bodyHtml: posts.bodyHtml,
      bodyText: posts.bodyText,
      state: posts.state,
      isThreadAuthor: sql<boolean>`${posts.authorId} = ${threads.authorId}`,
      createdAt: posts.createdAt,
      editedAt: posts.editedAt,
      editCount: posts.editCount,
      authorId: posts.authorId,
      authorHandle: users.handle,
      authorDisplayName: users.displayName,
      authorAvatarUrl: users.avatarUrl,
      authorTitle: sql<string | null>`(select name from titles where titles.id = users.title_id)`,
      authorRole: users.role,
      authorTrustLevel: users.trustLevel,
      replyToId: posts.replyToId,
      replyToFloor: replyPost.floor,
      replyToHandle: replyAuthor.handle,
      quotePostId: posts.quotePostId,
      quoteFloor: quotePost.floor,
      quoteHandle: quoteAuthor.handle,
      quoteBodyText: quotePost.bodyText,
    })
    .from(posts)
    .innerJoin(users, eq(posts.authorId, users.id))
    .innerJoin(threads, eq(posts.threadId, threads.id))
    // 被回复层与被引用层是两条独立的链，各用一个别名，不能共用一个 join。
    .leftJoin(replyPost, eq(replyPost.id, posts.replyToId))
    .leftJoin(replyAuthor, eq(replyAuthor.id, replyPost.authorId))
    .leftJoin(quotePost, eq(quotePost.id, posts.quotePostId))
    .leftJoin(quoteAuthor, eq(quoteAuthor.id, quotePost.authorId))
    .where(eq(posts.threadId, threadId))
    .orderBy(asc(posts.floor))
    .limit(limit);
}

/** 主题的可管理状态。三个布尔位 + 一个枚举，彼此独立。 */
export interface ThreadManageState {
  boardId: string;
  status: "open" | "locked" | "archived";
  isPinned: boolean;
  isFeatured: boolean;
}

export async function findThreadManageState(id: string): Promise<ThreadManageState | null> {
  const rows = await db
    .select({
      boardId: threads.boardId,
      status: threads.status,
      isPinned: threads.isPinned,
      isFeatured: threads.isFeatured,
    })
    .from(threads)
    .where(and(eq(threads.id, id), sql`${threads.deletedAt} is null`))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * 更新主题的管理状态。
 *
 * 只写传进来的字段，没传的保持原值 —— 用 undefined 而不是 false 表达「不改」。
 * 这一点很重要：如果这里用 false 兜底，一次「只看置顶」的请求会把精华位清掉。
 */
export async function updateThreadManageState(
  id: string,
  patch: { status?: "open" | "locked" | "archived"; isPinned?: boolean; isFeatured?: boolean },
): Promise<void> {
  const set: Record<string, unknown> = {};
  if (patch.status !== undefined) set.status = patch.status;
  if (patch.isPinned !== undefined) set.isPinned = patch.isPinned;
  if (patch.isFeatured !== undefined) set.isFeatured = patch.isFeatured;
  if (Object.keys(set).length === 0) return;

  await db.update(threads).set(set).where(eq(threads.id, id));
}

export interface ThreadTagRow {
  threadId: string;
  slug: string;
  name: string;
}

/** 批量取标签：一次查完，不按主题逐个查。 */
export async function listTagsForThreads(threadIds: string[]): Promise<ThreadTagRow[]> {
  if (threadIds.length === 0) return [];

  return db
    .select({ threadId: threadTags.threadId, slug: tags.slug, name: tags.name })
    .from(threadTags)
    .innerJoin(tags, eq(threadTags.tagId, tags.id))
    .where(inArray(threadTags.threadId, threadIds))
    .orderBy(asc(tags.name));
}
/* ---------- 主题编辑：标题与标签 ---------- */

export interface ThreadForEdit {
  id: string;
  authorId: string;
  boardId: string;
  title: string;
}

/**
 * 编辑前要的那几列。
 *
 * 不复用 findThreadById：那个查询为了详情展示连着 boards 与 users，
 * 而「能不能改」只取决于作者是谁 —— 多 join 两张表在这一步纯属浪费。
 */
export async function findThreadForEdit(id: string): Promise<ThreadForEdit | null> {
  const rows = await db
    .select({
      id: threads.id,
      authorId: threads.authorId,
      boardId: threads.boardId,
      title: threads.title,
    })
    .from(threads)
    .where(and(eq(threads.id, id), sql`${threads.deletedAt} is null`))
    .limit(1);

  return rows[0] ?? null;
}

/**
 * 软删除主题。
 *
 * 只写一个时间戳：楼层、订阅、标签全留着。恢复时不需要重建任何东西，
 * 而删掉的这段时间里所有出口都已经把它过滤干净了。
 */
export async function softDeleteThread(id: string): Promise<void> {
  await db.update(threads).set({ deletedAt: new Date() }).where(eq(threads.id, id));
}

/**
 * 改标题。
 *
 * titleTokens 必须跟着改：检索读的是那一列的分词结果。只改标题不改分词，
 * 结果是「改完搜新标题搜不到、搜旧标题反而命中」—— 这种不一致最难被发现，
 * 因为页面上看起来一切正常。
 */
export async function updateThreadTitle(
  id: string,
  title: string,
  titleTokens: string,
): Promise<void> {
  await db.update(threads).set({ title, titleTokens }).where(eq(threads.id, id));
}

/**
 * 整组替换标签。
 *
 * 不是追加：编辑标签的语义就是「这一组是我要的」，追加会让用户没法去掉标签。
 * usage_count 在同一个事务里手工增减 —— 它是「热门标签」的唯一排序依据，
 * 拿到事务外再扫一遍关系表既慢，又会和并发写入打架。
 *
 * 增量的那一侧按**实际插入成功的行**算（onConflictDoNothing + returning）：
 * 两个人同时给同一主题挂同一个标签时，第二个人插不进去，也就不该 +1。
 */
export async function replaceThreadTags(threadId: string, slugs: string[]): Promise<void> {
  const desired = [...new Set(slugs.map((slug) => slug.trim().toLowerCase()).filter(Boolean))];

  await db.transaction(async (tx) => {
    const current = await tx
      .select({ tagId: threadTags.tagId, slug: tags.slug })
      .from(threadTags)
      .innerJoin(tags, eq(threadTags.tagId, tags.id))
      .where(eq(threadTags.threadId, threadId));

    const bySlug = new Map(current.map((row) => [row.slug.toLowerCase(), row.tagId]));

    const missing = desired.filter((slug) => !bySlug.has(slug));
    if (missing.length > 0) {
      const created = await tx
        .insert(tags)
        .values(missing.map((slug) => ({ slug, name: slug })))
        .returning({ id: tags.id, slug: tags.slug });
      for (const row of created) bySlug.set(row.slug.toLowerCase(), row.id);
    }

    const desiredIds = desired
      .map((slug) => bySlug.get(slug))
      .filter((id): id is string => Boolean(id));
    const desiredSet = new Set(desiredIds);
    const currentIds = current.map((row) => row.tagId);
    const currentSet = new Set(currentIds);

    const toAdd = desiredIds.filter((id) => !currentSet.has(id));
    const toRemove = currentIds.filter((id) => !desiredSet.has(id));

    if (toRemove.length > 0) {
      await tx
        .delete(threadTags)
        .where(and(eq(threadTags.threadId, threadId), inArray(threadTags.tagId, toRemove)));
      // 减到 0 就不再往下走：usage_count 是计数，不该出现负数。
      await tx
        .update(tags)
        .set({ usageCount: sql`greatest(${tags.usageCount} - 1, 0)` })
        .where(inArray(tags.id, toRemove));
    }

    if (toAdd.length > 0) {
      const inserted = await tx
        .insert(threadTags)
        .values(toAdd.map((tagId) => ({ threadId, tagId })))
        .onConflictDoNothing()
        .returning({ tagId: threadTags.tagId });
      const added = inserted.map((row) => row.tagId);
      if (added.length > 0) {
        await tx
          .update(tags)
          .set({ usageCount: sql`${tags.usageCount} + 1` })
          .where(inArray(tags.id, added));
      }
    }
  });
}

