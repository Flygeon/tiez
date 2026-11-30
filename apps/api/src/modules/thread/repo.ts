import { and, asc, desc, eq, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../../db/client.ts";
import {
  boards,
  follows,
  posts,
  tags,
  threadReads,
  threadTags,
  threads,
  userBlocks,
  users,
} from "../../db/schema.ts";

export interface ThreadListRow {
  id: string;
  number: number;
  title: string;
  /** 主题状态。前端要据此显示「已锁定」并决定维护者菜单里的文案。 */
  status: "open" | "locked" | "archived";
  /** 主题类型。前端据此显示类型徽标、决定「采纳答案」是否出现。 */
  kind: "discussion" | "question" | "announcement" | "poll" | "lottery";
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
  /** 已分配的最大楼层号（post_seq），与 readFloor 比较得出是否有新回复 */
  maxFloor: number;
  /** 积分高亮卡生效中 */
  highlighted: boolean;
  /** 当前登录者读到的楼层；未登录或没读过为 null */
  readFloor: number | null;
}

export type ThreadSort = "recent" | "newest" | "most_replied";

/** 排序定义：每个排序有各自断点字段，游标须记录排序键以免切换后错位。 */
const SORT_SPECS = {
  recent: { column: threads.lastPostedAt, direction: "desc" as const },
  newest: { column: threads.createdAt, direction: "desc" as const },
  // 「回复最多」按回复数倒序，游标断点用 (postCount, id)。
  most_replied: { column: threads.postCount, direction: "desc" as const },
} satisfies Record<ThreadSort, { column: unknown; direction: "asc" | "desc" }>;

export interface ThreadQuery {
  boardSlug?: string;
  /** 标签 slug。给了就只留挂了该标签的主题。 */
  tagSlug?: string;
  sort: ThreadSort;
  featuredOnly?: boolean;
  solvedOnly?: boolean;
  /** 给了就只留这个用户关注的人发的主题（首页「关注」筛选）。 */
  followedBy?: string;
  /** 当前登录者：用来带出阅读进度，并隐藏其屏蔽的人发的主题 */
  viewerId?: string;
  /** 游标断点。undefined 表示第一页。 */
  after?: { key: string; id: string };
  limit: number;
}

/** 列表行公共的三列：最大楼层、高亮、阅读进度（标量子查询走 thread_reads 主键） */
function listExtras(viewerId: string | undefined) {
  return {
    maxFloor: threads.postSeq,
    highlighted: sql<boolean>`coalesce(${threads.highlightUntil} > now(), false)`,
    readFloor: viewerId
      ? sql<number | null>`(select ${threadReads.lastFloor} from ${threadReads} where ${threadReads.userId} = ${viewerId} and ${threadReads.threadId} = ${threads.id})`
      : sql<number | null>`null::int`,
  };
}

/** 热门：近 48 小时的回复数为主、浏览数为辅，只取前若干条，不分页 */
export async function listHotThreads(limit: number, viewerId?: string): Promise<ThreadListRow[]> {
  const recentReplies = sql<number>`(select count(*)::int from ${posts} where ${posts.threadId} = ${threads.id} and ${posts.createdAt} > now() - interval '48 hours' and ${posts.state} = 'visible')`;
  return db
    .select({
      ...LIST_COLUMNS,
      ...listExtras(viewerId),
    })
    .from(threads)
    .innerJoin(boards, eq(threads.boardId, boards.id))
    .innerJoin(users, eq(threads.authorId, users.id))
    .where(
      and(
        sql`${threads.status} <> 'archived'`,
        sql`${threads.deletedAt} is null`,
        sql`${threads.minTrustLevel} = 0`,
        sql`${threads.lastPostedAt} > now() - interval '48 hours'`,
      ),
    )
    .orderBy(desc(sql`${recentReplies} * 10 + ln(${threads.viewCount} + 1)`), desc(threads.lastPostedAt))
    .limit(limit);
}

/** 相关主题：共享标签越多越靠前，其次同版块，最后按最近活跃 */
export async function listRelatedThreads(threadId: string, limit: number): Promise<ThreadListRow[]> {
  const shared = sql<number>`(select count(*)::int from thread_tags t1 join thread_tags t2 on t2.tag_id = t1.tag_id where t1.thread_id = ${threadId} and t2.thread_id = ${threads.id})`;
  const sameBoard = sql<number>`case when ${threads.boardId} = (select src.board_id from threads src where src.id = ${threadId}) then 1 else 0 end`;
  return db
    .select({
      ...LIST_COLUMNS,
      ...listExtras(undefined),
    })
    .from(threads)
    .innerJoin(boards, eq(threads.boardId, boards.id))
    .innerJoin(users, eq(threads.authorId, users.id))
    .where(
      and(
        sql`${threads.id} <> ${threadId}`,
        sql`${threads.status} <> 'archived'`,
        sql`${threads.deletedAt} is null`,
        sql`${threads.minTrustLevel} = 0`,
        sql`(${shared} > 0 or ${sameBoard} = 1)`,
      ),
    )
    .orderBy(desc(shared), desc(sameBoard), desc(threads.lastPostedAt))
    .limit(limit);
}

const LIST_COLUMNS = {
  id: threads.id,
  number: threads.number,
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
};

/** 主题列表分页用「排序键 + id」复合断点，只用 sort_key 会漏同一时间戳的记录。 */
export async function listThreads(
  query: ThreadQuery,
): Promise<{ rows: ThreadListRow[]; nextCursor: { key: string; id: string } | null }> {
  const spec = SORT_SPECS[query.sort];
  const conditions: SQL[] = [
    sql`${threads.status} <> 'archived'`,
    // 软删除主题必须在每个出口都消失，不能只在某一处过滤。
    sql`${threads.deletedAt} is null`,
  ];

  if (query.boardSlug) {
    conditions.push(sql`lower(${boards.slug}) = lower(${query.boardSlug})`);
  }
  if (query.tagSlug) {
    // 标签过滤用 EXISTS 而非 join：join 会按标签数重复行，破坏「多取一条」分页判断。
    conditions.push(
      sql`exists (
        select 1 from ${threadTags}
        join ${tags} on ${tags.id} = ${threadTags.tagId}
        where ${threadTags.threadId} = ${threads.id}
          and lower(${tags.slug}) = lower(${query.tagSlug})
      )`,
    );
  }
  if (query.featuredOnly) {
    conditions.push(sql`${threads.isFeatured} = true`);
  }
  if (query.solvedOnly) {
    conditions.push(sql`${threads.solvedPostId} is not null`);
  }
  if (query.followedBy) {
    // 同标签过滤用 EXISTS：不改变行数，分页的「多取一条」判断不受影响
    conditions.push(
      sql`exists (
        select 1 from ${follows}
        where ${follows.followerId} = ${query.followedBy}
          and ${follows.followeeId} = ${threads.authorId}
      )`,
    );
  }
  if (query.viewerId) {
    conditions.push(
      sql`not exists (
        select 1 from ${userBlocks}
        where ${userBlocks.blockerId} = ${query.viewerId}
          and ${userBlocks.blockedId} = ${threads.authorId}
      )`,
    );
  }
  if (query.after) {
    // 断点键随排序转成真实类型（时间 Date、计数数字），避免时区与格式问题。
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
      number: threads.number,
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
      ...listExtras(query.viewerId),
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
/** 详情页比列表多一个 boardId 与 authorId：板块版主权限与「只看楼主」要按它们算。 */
export interface ThreadDetailRow extends ThreadListRow {
  boardId: string;
  authorId: string;
  minTrustLevel: number;
  lotteryPrize: string | null;
  lotteryWinnerCount: number;
  lotteryWinners: unknown;
  lotteryDrawnAt: Date | null;
}

const THREAD_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 将路径参数（递增序号或 UUID）统一解析为内部 thread.id（UUID）。 */
export async function resolveThreadId(idOrNumber: string): Promise<string | null> {
  const trimmed = idOrNumber.trim();
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isSafeInteger(num) || num <= 0) return null;
    const rows = await db
      .select({ id: threads.id })
      .from(threads)
      .where(and(eq(threads.number, num), sql`${threads.deletedAt} is null`))
      .limit(1);
    return rows[0]?.id ?? null;
  }
  if (THREAD_UUID_RE.test(trimmed)) return trimmed;
  return null;
}

export async function findThreadById(id: string, viewerId?: string): Promise<ThreadDetailRow | null> {
  const rows = await db
    .select({
      id: threads.id,
      number: threads.number,
      boardId: threads.boardId,
      authorId: threads.authorId,
      title: threads.title,
      status: threads.status,
      kind: threads.kind,
      minTrustLevel: threads.minTrustLevel,
      lotteryPrize: threads.lotteryPrize,
      lotteryWinnerCount: threads.lotteryWinnerCount,
      lotteryWinners: threads.lotteryWinners,
      lotteryDrawnAt: threads.lotteryDrawnAt,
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
      ...listExtras(viewerId),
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
  bodyMd: string;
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

export interface ListPostsOptions {
  afterFloor?: number;
  sort?: "asc" | "desc";
  authorId?: string;
}

/** 主题楼层列表保留软删除楼层（state='deleted'）供前端占位，避免楼层号出现空洞。 */
export async function listPostsByThread(
  threadId: string,
  limit: number,
  options: ListPostsOptions = {},
): Promise<PostListRow[]> {
  // 自连接用 drizzle alias 而非手写表别名，手写别名拿不到列级类型。
  const replyPost = alias(posts, "reply_post");
  const replyAuthor = alias(users, "reply_author");
  const quotePost = alias(posts, "quote_post");
  const quoteAuthor = alias(users, "quote_author");

  const conditions: SQL[] = [eq(posts.threadId, threadId)];
  if (options.authorId) {
    conditions.push(eq(posts.authorId, options.authorId));
  }
  if (options.afterFloor !== undefined) {
    conditions.push(
      options.sort === "desc"
        ? sql`${posts.floor} < ${options.afterFloor}`
        : sql`${posts.floor} > ${options.afterFloor}`,
    );
  }

  const orderDir = options.sort === "desc" ? desc(posts.floor) : asc(posts.floor);

  return db
    .select({
      id: posts.id,
      floor: posts.floor,
      bodyMd: posts.bodyMd,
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
    .where(and(...conditions))
    .orderBy(orderDir)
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

/** 更新主题管理状态只写传入字段，用 undefined 而非 false 表示「不改」。 */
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

export async function updateThreadBoard(id: string, boardId: string): Promise<boolean> {
  const board = await db.select({ id: boards.id }).from(boards).where(eq(boards.id, boardId)).limit(1);
  if (board.length === 0) return false;
  await db.update(threads).set({ boardId }).where(eq(threads.id, id));
  return true;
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

export interface ThreadLastPosterRow {
  threadId: string;
  displayName: string;
}

/**
 * 批量取每个主题最后一条可见回复的作者。
 * DISTINCT ON 走 posts_thread_floor_idx；只认楼层号 > 1 的行——第 1 楼是主题正文，
 * 把楼主算成「最后回复」会误导。没有回复的主题不会出现在结果里。
 */
export async function listLastPostersForThreads(
  threadIds: string[],
): Promise<ThreadLastPosterRow[]> {
  if (threadIds.length === 0) return [];

  // 每个主题只要最后一层：LATERAL + LIMIT 1 沿 (thread_id, floor) 索引倒着取一行。
  // 原来的 DISTINCT ON 要把这些主题的全部可见楼层读出来排序，回帖越多越慢
  const ids = sql.join(
    threadIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const result = await db.execute<{ thread_id: string; display_name: string }>(sql`
    select t.id as thread_id, u.display_name
    from unnest(array[${ids}]) as t(id)
    cross join lateral (
      select p.author_id from ${posts} p
      where p.thread_id = t.id and p.state = 'visible' and p.floor > 1
      order by p.floor desc
      limit 1
    ) lp
    join ${users} u on u.id = lp.author_id
  `);
  return result.rows.map((row) => ({ threadId: row.thread_id, displayName: row.display_name }));
}
/* ---------- 主题编辑：标题与标签 ---------- */

export interface ThreadForEdit {
  id: string;
  authorId: string;
  boardId: string;
  title: string;
}

/** 编辑前要的几列；不复用详情查询，避免多余 join。 */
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

/** 软删除主题：只写时间戳，楼层/订阅/标签全留，恢复无需重建。 */
export async function softDeleteThread(id: string): Promise<void> {
  await db.update(threads).set({ deletedAt: new Date() }).where(eq(threads.id, id));
}

/** 改标题时 titleTokens 必须同步更新，否则新标题搜不到、旧标题反而命中。 */
export async function updateThreadTitle(
  id: string,
  title: string,
  titleTokens: string,
): Promise<void> {
  await db.update(threads).set({ title, titleTokens }).where(eq(threads.id, id));
}

/** 整组替换标签，usage_count 在同一事务内按实际插入成功的行增减。 */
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

