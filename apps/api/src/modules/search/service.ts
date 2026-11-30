import { clampLimit, decodeCursor, encodeCursor } from "../../lib/cursor.ts";
import { validationFailed } from "../../lib/errors.ts";
import { buildSnippet, keywordsOf } from "../../lib/highlight.ts";
import { tokenizeQuery } from "../../lib/tokens.ts";
import { searchThreads, suggest, type SearchSort } from "./repo.ts";

/** 检索业务逻辑：查询须与写入同一套分词，高亮在 Node 侧拼。 */

export interface SearchResultItem {
  id: string;
  number: number;
  title: string;
  /** 带 <mark> 的片段，已转义，前端直接渲染。 */
  highlight: string;
  postCount: number;
  viewCount: number;
  isSolved: boolean;
  solvedPostId: string | null;
  isFeatured: boolean;
  isPinned: boolean;
  lastPostedAt: string;
  createdAt: string;
  board: { slug: string; name: string };
  author: { handle: string; displayName: string };
  rank: number;
}

export interface SearchParams {
  q?: string;
  board?: string;
  tag?: string;
  sort?: string;
  /** 作者 handle，可带 @ */
  author?: string;
  /** 时间范围：day / week / month / year，其余为不限 */
  range?: string;
  /** "1" 只看已解决 */
  solved?: string;
  cursor?: string;
  limit?: string;
}

const RANGE_DAYS: Record<string, number> = { day: 1, week: 7, month: 30, year: 365 };

export async function runSearch(params: SearchParams): Promise<{
  results: SearchResultItem[];
  users: Array<{ handle: string; displayName: string }>;
  nextCursor: string | null;
  total: number | null;
}> {
  const raw = (params.q ?? "").trim();
  if (raw.length === 0) {
    throw validationFailed("请输入检索词", [{ field: "q", message: "检索词不能为空" }]);
  }
  if (raw.length > 100) {
    throw validationFailed("检索词太长", [{ field: "q", message: "最多 100 个字符" }]);
  }

  const sort: SearchSort = params.sort === "newest" ? "newest" : "relevance";
  const limit = clampLimit(params.limit);

  const tsQuery = tokenizeQuery(raw);
  // 分词后为空（如全是标点）时 tsquery 恒假，直接返回无结果。
  if (tsQuery.trim().length === 0) {
    throw validationFailed("检索词里没有可检索的内容", [
      { field: "q", message: "请换一个检索词" },
    ]);
  }

  let after: { key: string; id: string } | undefined;
  if (params.cursor) after = decodeCursor(params.cursor);

  const keywords = keywordsOf(raw);
  const { rows, nextCursor } = await searchThreads({
    tsQuery,
    keywords,
    boardSlug: params.board,
    tagSlug: params.tag,
    authorHandle: params.author?.trim().replace(/^@/, "") || undefined,
    since: params.range && RANGE_DAYS[params.range]
      ? new Date(Date.now() - RANGE_DAYS[params.range]! * 86_400_000)
      : undefined,
    solvedOnly: params.solved === "1",
    sort,
    after,
    limit,
  });

  const userRows = params.cursor ? [] : (await suggest(raw)).users;

  return {
    users: userRows,
    results: rows.map((row) => ({
      id: row.id,
      number: row.number,
      title: row.title,
      highlight: buildSnippet(row.bodyText, keywords),
      postCount: row.postCount,
      viewCount: row.viewCount,
      isSolved: row.isSolved,
      solvedPostId: row.solvedPostId,
      isFeatured: row.isFeatured,
      isPinned: row.isPinned,
      lastPostedAt: row.lastPostedAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      board: { slug: row.boardSlug, name: row.boardName },
      author: { handle: row.authorHandle, displayName: row.authorDisplayName },
      rank: Number(row.rank),
    })),
    nextCursor: nextCursor ? encodeCursor(nextCursor) : null,
    // 不返回总数：游标分页每页算全表，界面只显示「还有更多」。
    total: null,
  };
}

export async function runSuggest(q: string): Promise<{
  titles: Array<{ id: string; title: string }>;
  tags: Array<{ slug: string; name: string; usageCount: number }>;
  users: Array<{ handle: string; displayName: string }>;
}> {
  const trimmed = q.trim();
  // 空查询不查库：前缀补全在首字符前无意义。
  if (trimmed.length === 0) return { titles: [], tags: [], users: [] };
  return suggest(trimmed);
}
