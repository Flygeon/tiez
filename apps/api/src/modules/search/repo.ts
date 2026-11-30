import { and, desc, eq, lt, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { boards, tags, threadTags, threads, users } from "../../db/schema.ts";

/** 检索数据层：走 threads.search_vector，关键词由 service 用 jieba 切好后传入。 */

export type SearchSort = "relevance" | "newest";

export interface SearchQuery {
  /** 已经切好、空格分隔的词序列。 */
  tsQuery: string;
  /** 原始查询词，用于在 Node 侧拼高亮片段。 */
  keywords: string[];
  boardSlug?: string;
  tagSlug?: string;
  /** 作者 handle */
  authorHandle?: string;
  /** 只要发布于此刻之后的主题 */
  since?: Date;
  solvedOnly?: boolean;
  sort: SearchSort;
  after?: { key: string; id: string };
  limit: number;
}

export interface SearchRow {
  id: string;
  number: number;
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

/** 检索分页两排序断点不同：relevance 用 (rank, id)，newest 用 (lastPostedAt, id)。 */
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

  if (query.authorHandle) {
    conditions.push(sql`lower(${users.handle}) = lower(${query.authorHandle})`);
  }
  if (query.since) {
    conditions.push(sql`${threads.createdAt} >= ${query.since}`);
  }
  if (query.solvedOnly) {
    conditions.push(sql`${threads.solvedPostId} is not null`);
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
      number: threads.number,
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
      // 首楼正文用子查询取 floor = 1，避免 join 后去重。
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

export interface SuggestRow {
  titles: Array<{ id: string; title: string }>;
  tags: Array<{ slug: string; name: string; usageCount: number }>;
  users: Array<{ handle: string; displayName: string }>;
}

/** 前缀补全：标题走 trgm 相似度，因为半截词拼不出合法 tsquery。 */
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
