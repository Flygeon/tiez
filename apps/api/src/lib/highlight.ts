/**
 * 高亮片段。
 *
 * 为什么不用 PostgreSQL 的 ts_headline：它按解析器切出的词去标亮，
 * 而 'simple' 配置按空白与标点切分——一整句中文在里面只是一个词。
 * 实测 ts_headline('simple', '两千万行数据，jieba 分词写进 tsvector…', websearch_to_tsquery('simple','索引'))
 * 返回的片段里一个 <mark> 都没有。它不是慢，是正确的输出里没有可标的位置。
 *
 * 所以片段在这里拼：用与写入时同一套分词把查询切成词，
 * 在正文里找这些词的位置，取第一个命中点周围的一段，逐个包 <mark>。
 */

const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;

/** 片段里高亮前后的字数。太长会挤掉列表行，太短看不清上下文。 */
const SNIPPET_BEFORE = 40;
const SNIPPET_AFTER = 120;

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export interface KeywordHit {
  /** 词在原文里的起点。 */
  start: number;
  /** 终点（不含）。 */
  end: number;
}

/**
 * 找出所有命中位置。
 *
 * 按长度倒序匹配：先找「表单状态」再找「表单」，否则长词会被短词切碎，
 * 高亮出来是一堆零散的 <mark>。
 */
export function findHits(text: string, keywords: string[]): KeywordHit[] {
  const lowerText = text.toLowerCase();
  const ordered = [...new Set(keywords.filter((word) => word.length > 0))].sort(
    (a, b) => b.length - a.length,
  );

  const hits: KeywordHit[] = [];
  for (const keyword of ordered) {
    const needle = keyword.toLowerCase();
    let from = 0;
    for (;;) {
      const index = lowerText.indexOf(needle, from);
      if (index < 0) break;
      const end = index + needle.length;
      // 与已有命中重叠就跳过：同一个字被两层 <mark> 包起来会渲染成嵌套标签。
      const overlaps = hits.some((hit) => index < hit.end && end > hit.start);
      if (!overlaps) hits.push({ start: index, end });
      from = end;
    }
  }

  return hits.sort((a, b) => a.start - b.start);
}

/**
 * 生成一段带 <mark> 的片段。
 *
 * 返回的字符串已经转义过，调用方可以直接 dangerouslySetInnerHTML。
 * 这一点必须写清楚：**不要再转义一次**，否则 <mark> 会变成可见的 &lt;mark&gt;。
 */
export function buildSnippet(text: string, keywords: string[]): string {
  const flat = text.replaceAll(/\s+/g, " ").trim();
  if (flat.length === 0) return "";

  const hits = findHits(flat, keywords);
  if (hits.length === 0) {
    // 没有命中（比如只命中了标题）也要给一段开头，否则列表行是空的。
    return escapeHtml(flat.slice(0, SNIPPET_AFTER));
  }

  const first = hits[0]!;
  const from = Math.max(0, first.start - SNIPPET_BEFORE);
  const to = Math.min(flat.length, first.end + SNIPPET_AFTER);

  let cursor = from;
  let out = "";
  for (const hit of hits) {
    if (hit.start < from || hit.end > to) continue;
    out += escapeHtml(flat.slice(cursor, hit.start));
    out += `<mark>${escapeHtml(flat.slice(hit.start, hit.end))}</mark>`;
    cursor = hit.end;
  }
  out += escapeHtml(flat.slice(cursor, to));

  // 截断处加省略号，读者才知道这不是正文开头。
  const prefix = from > 0 ? "…" : "";
  const suffix = to < flat.length ? "…" : "";
  return prefix + out + suffix;
}

/**
 * 从查询串里取关键词。
 *
 * 拉丁词直接整词用，中文按二元切分：jieba 给出的「表单状态」是一个词，
 * 但它在正文里可能被切成「表单」「状态」，用整词去 indexOf 找不到。
 * 二元切分对中文检索的召回是够的，误伤也只是多标几个字。
 */
export function keywordsOf(query: string): string[] {
  const words = query
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0);

  const keywords: string[] = [];
  for (const word of words) {
    // 整词永远排在前面：findHits 按长度倒序匹配，这样「表单状态」在正文里
    // 连续出现时会被整体标亮，而不是被切成两个相邻的 <mark>。
    keywords.push(word);
    if (!CJK.test(word) || word.length <= 2) continue;

    for (let index = 0; index < word.length - 1; index += 1) {
      keywords.push(word.slice(index, index + 2));
    }
  }

  return keywords;
}
