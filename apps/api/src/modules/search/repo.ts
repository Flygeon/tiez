import { and, desc, eq, lt, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { boards, entries, posts, tags, threadTags, threads, users } from "../../db/schema.ts";

/**
 * 检索的数据层。
 *
 * 走 threads.search_vector（由 title_tokens / body_tokens 生成的 tsvector），
 * 关键词向量在 service 层用 jieba 切好传进来——数据库这边只认 'simple' 配置，
 * 因为它只需要按空格切分已经分好的词。
 */

export type SearchSort = "relevance" | "newest";

export interface SearchQuery {
  /** 已经切好、空格分隔的词序列。 */
  tsQuery: string;
  /** 原始查询词，用于在 Node 侧拼高亮片段。 */
  keywords: string[];
  boardSlug?: string;
  tagSlug?: string;
  sort: SearchSort;
  after?: { key: string; id: string };
  limit: number;
}

export interface SearchRow {
  id: string;
  title: string;
  postCount: number;
  viewCount: number;
  isSolved: boolean;
  solvedPostId: string | null;
  isFeatured: boolean;
  isPinned: boolean;
  lastPostedAt: Date;
  createdAt: Date;
  boardSlug: string;
  boardName: string;
  authorHandle: string;
  authorDisplayName: string;
  /** ts_rank 得分，relevance 排序用；newest 排序时也返回，前端可以不改形状。 */
  rank: number;
  /** 首楼正文，用来在 Node 侧拼片段。 */
  bodyText: string;
}

/**
 * 检索。
 *
 * 两个排序的断点不同：
 *   relevance —— (rank, id)，rank 是浮点，不能用 createdAt
 *   newest    —— (lastPostedAt, id)
 * 游标里记着 key 的原样字符串，这里按排序还原成对应类型。
 */
export async function searchThreads(
  query: SearchQuery,
): Promise<{ rows: SearchRow[]; nextCursor: { key: string; id: string } | null }> {
  const conditions: SQL[] = [
    sql`${threads.status} <> 'archived'`,
    sql`${threads.deletedAt} is null`,
    sql`${threads.searchVector} @@ websearch_to_tsquery('simple', ${query.tsQuery})`,
  ];

  if (query.boardSlug) {
    conditions.push(sql`lower(${boards.slug}) = lower(${query.boardSlug})`);
  }
  if (query.tagSlug) {
    // 标签过滤走子查询，避免 join 之后一个主题命中多个标签行、结果重复。
    conditions.push(
      sql`exists (select 1 from ${threadTags} inner join ${tags} on ${tags.id} = ${threadTags.tagId} where ${threadTags.threadId} = ${threads.id} and lower(${tags.slug}) = lower(${query.tagSlug}))`,
    );
  }

  const rankExpr = sql<number>`ts_rank(${threads.searchVector}, websearch_to_tsquery('simple', ${query.tsQuery}))`;

  if (query.after) {
    if (query.sort === "relevance") {
      const cursorRank = Number(query.after.key);
      if (!Number.isFinite(cursorRank)) throw new Error("游标键与排序方式不匹配");
      // rank 可能相等（大量文档共享同一分数），靠 id 决胜。
      const tieBreak = and(sql`${rankExpr} = ${cursorRank}`, lt(threads.id, query.after.id));
      conditions.push(or(sql`${rankExpr} < ${cursorRank}`, tieBreak) as SQL);
    } else {
      const cursorTime = new Date(query.after.key);
      const tieBreak = and(eq(threads.lastPostedAt, cursorTime), lt(threads.id, query.after.id));
      conditions.push(or(lt(threads.lastPostedAt, cursorTime), tieBreak) as SQL);
    }
  }

  const orderBy =
    query.sort === "relevance"
      ? [desc(rankExpr), desc(threads.id)]
      : [desc(threads.lastPostedAt), desc(threads.id)];

  const rows = await db
    .select({
      id: threads.id,
      title: threads.title,
      postCount: threads.postCount,
      viewCount: threads.viewCount,
      isSolved: sql<boolean>`${threads.solvedPostId} is not null`,
      solvedPostId: threads.solvedPostId,
      isFeatured: threads.isFeatured,
      isPinned: threads.isPinned,
      lastPostedAt: threads.lastPostedAt,
      createdAt: threads.createdAt,
      boardSlug: boards.slug,
      boardName: boards.name,
      authorHandle: users.handle,
      authorDisplayName: users.displayName,
      rank: rankExpr,
      // 首楼的正文。用子查询而不是 join posts：一个主题有很多楼层，
      // join 之后要再去重，而这里只需要 floor = 1 的那一条。
      bodyText: sql<string>`coalesce((
        select p.body_text from posts p
        where p.thread_id = ${threads.id} and p.floor = 1 and p.state = 'visible'
        limit 1
      ), '')`,
    })
    .from(threads)
    .innerJoin(boards, eq(threads.boardId, boards.id))
    .innerJoin(users, eq(threads.authorId, users.id))
    .where(and(...conditions))
    .orderBy(...orderBy)
    .limit(query.limit + 1);

  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const last = page[page.length - 1];

  let nextCursor: { key: string; id: string } | null = null;
  if (hasMore && last) {
    const key =
      query.sort === "relevance" ? String(last.rank) : last.lastPostedAt.toISOString();
    nextCursor = { key, id: last.id };
  }

  return { rows: page, nextCursor };
}

export interface EntrySearchRow {
  id: string;
  slug: string;
  title: string;
  bodyText: string;
  updatedAt: Date;
  rank: number;
}

/**
 * 条目检索。
 *
 * 条目与主题共用一个检索框，但不共用游标分页：条目是少量、稳定的文档
 * （一个站通常几十到几百条），把前几条直接挂在第一页顶上，比让用户
 * 在两个页签之间来回切换有用得多。
 *
 * 只查已发布的：草稿是作者自己还没想好的东西，被搜到等于把草稿箱敞开。
 */
export async function searchEntries(tsQuery: string, limit = 5): Promise<EntrySearchRow[]> {
  const rankExpr = sql<number>`ts_rank(${entries.searchVector}, websearch_to_tsquery('simple', ${tsQuery}))`;

  return db
    .select({
      id: entries.id,
      slug: entries.slug,
      title: entries.title,
      bodyText: entries.bodyText,
      updatedAt: entries.updatedAt,
      rank: rankExpr,
    })
    .from(entries)
    .where(
      and(
        sql`${entries.status} = 'published'`,
        sql`${entries.searchVector} @@ websearch_to_tsquery('simple', ${tsQuery})`,
      ),
    )
    .orderBy(desc(rankExpr), desc(entries.updatedAt))
    .limit(limit);
}

export interface SuggestRow {
  titles: Array<{ id: string; title: string }>;
  tags: Array<{ slug: string; name: string; usageCount: number }>;
  users: Array<{ handle: string; displayName: string }>;
}

/**
 * 前缀补全：标题、标签、成员三路各取几条。
 *
 * 标题走 trgm 相似度而不是 tsquery：补全是「打了一半」，
 * 「把表单」还没有完整的词，tsquery 拼不出合法查询。
 */
export async function suggest(q: string): Promise<SuggestRow> {
  const like = `%${q}%`;

  const titles = await db
    .select({ id: threads.id, title: threads.title })
    .from(threads)
    .where(
      and(
        sql`${threads.status} <> 'archived'`,
        sql`${threads.title} ilike ${like}`,
      ),
    )
    .orderBy(desc(sql`similarity(${threads.title}, ${q})`), desc(threads.lastPostedAt))
    .limit(5);

  const tagRows = await db
    .select({ slug: tags.slug, name: tags.name, usageCount: tags.usageCount })
    .from(tags)
    .where(sql`${tags.name} ilike ${like} or ${tags.slug} ilike ${like}`)
    .orderBy(desc(tags.usageCount))
    .limit(5);

  const userRows = await db
    .select({ handle: users.handle, displayName: users.displayName })
    .from(users)
    .where(sql`${users.handle} ilike ${like} or ${users.displayName} ilike ${like}`)
    .orderBy(desc(users.trustLevel))
    .limit(5);

  return { titles, tags: tagRows, users: userRows };
}

/**
 * 主题的搜索辅助信息：有没有被检索向量覆盖。
 *
 * 编辑标题或首楼之后要重算 tokens。生成列会自动跟着变，
 * 但前提是 title_tokens / body_tokens 被更新了——这一步在 thread repo 里做。
 */
export async function refreshThreadTokens(
  threadId: string,
  titleTokens: string,
  bodyTokens: string,
): Promise<void> {
  await db.update(threads).set({ titleTokens, bodyTokens }).where(eq(threads.id, threadId));
}

/** 首楼正文，用于编辑后重算 body_tokens。 */
export async function findFirstPostBody(threadId: string): Promise<string | null> {
  const rows = await db
    .select({ bodyText: posts.bodyText })
    .from(posts)
    .where(and(eq(posts.threadId, threadId), eq(posts.floor, 1)))
    .limit(1);
  return rows[0]?.bodyText ?? null;
}
