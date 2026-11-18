import { clampLimit, decodeCursor, encodeCursor } from "../../lib/cursor.ts";
import { validationFailed } from "../../lib/errors.ts";
import { buildSnippet, keywordsOf } from "../../lib/highlight.ts";
import { tokenizeQuery } from "../../lib/tokens.ts";
import { searchEntries, searchThreads, suggest, type SearchSort } from "./repo.ts";

/**
 * 检索的业务逻辑。
 *
 * 两个细节值得单独说：
 *
 * 1. 查询串必须和写入走同一套分词（tokenizeQuery）。「表单状态」在写入时
 *    被切成「表单 状态」，查询时若原样传给 websearch_to_tsquery，数据库
 *    会把它当一个词，永远匹配不上。
 *
 * 2. 高亮在 Node 侧拼（见 lib/highlight.ts）。ts_headline 对连续中文
 *    产不出 <mark>，因为它按空白切词，而正文里的中文没有空白。
 */

export interface SearchResultItem {
  id: string;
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
  cursor?: string;
  limit?: string;
}

export interface EntrySearchItem {
  id: string;
  slug: string;
  title: string;
  highlight: string;
  updatedAt: string;
  rank: number;
}

export async function runSearch(params: SearchParams): Promise<{
  results: SearchResultItem[];
  /** 只在第一页返回：条目数量少，翻页时不必重复带。 */
  entries: EntrySearchItem[];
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
  // 分词之后什么都没剩（比如输入全是标点），tsquery 会是空的，
  // 那样 WHERE 子句恒假——不如直接告诉用户没有可检索的词。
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
    sort,
    after,
    limit,
  });

  const entryRows = params.cursor ? [] : await searchEntries(tsQuery);

  return {
    entries: entryRows.map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      highlight: buildSnippet(row.bodyText, keywords),
      updatedAt: row.updatedAt.toISOString(),
      rank: Number(row.rank),
    })),
    results: rows.map((row) => ({
      id: row.id,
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
    // 不返回总数：count(*) over() 在游标分页里每页都算一遍全表，
    // 而界面从来不显示「共 N 条」——它们显示的是「还有更多」。
    total: null,
  };
}

export async function runSuggest(q: string): Promise<{
  titles: Array<{ id: string; title: string }>;
  tags: Array<{ slug: string; name: string; usageCount: number }>;
  users: Array<{ handle: string; displayName: string }>;
}> {
  const trimmed = q.trim();
  // 空查询不查库：前缀补全在输入第一个字符之前没有意义，
  // 而三张表各扫一遍的成本不该由「刚点进搜索框」触发。
  if (trimmed.length === 0) return { titles: [], tags: [], users: [] };
  return suggest(trimmed);
}
