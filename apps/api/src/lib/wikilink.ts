import { parseFragment } from "parse5";

/**
 * 双链抽取：从 sanitize 后的 HTML 里找出所有 [[slug]] / [[slug|显示文字]]。
 *
 * **为什么用 parse5 而不是正则扫全文**（准则十三）：
 * `[[...]]` 是我们自己的行内语法，对它用正则是合理的；
 * 但它嵌在 HTML 里，而 HTML 是成熟格式 —— 用正则去扒标签边界必然出错：
 * 属性值里的 `[[`、注释里的、`<code>` 里的示例，都会被误当成真实链接。
 * 做法是先解析成树，只对**文本节点**跑正则，并跳过代码块。
 */

/**
 * 这些标签里的内容不算链接。
 *
 * `<code>` / `<pre>` 里出现 `[[foo]]` 是示例，不是真的想链接到 foo ——
 * 把它们算进去会让「贴一段语法说明」变成「声明了五条不存在的链接」。
 */
const SKIP_TAGS = new Set(["code", "pre", "script", "style"]);

/** 匹配 [[slug]] 或 [[slug|显示文字]]。slug 不允许含 ]] 与 |。 */
const WIKI_LINK = /\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]/g;

export interface WikiLinkHit {
  /** 目标条目的 slug（已 trim + 小写，与 entries.slug 的唯一索引一致）。 */
  slug: string;
  /** 显示文字。没写就是 slug 本身。 */
  label: string;
}

interface DomNode {
  nodeName?: string;
  value?: string;
  tagName?: string;
  childNodes?: DomNode[];
  content?: { childNodes?: DomNode[] };
}

export function extractWikiLinks(html: string): WikiLinkHit[] {
  if (!html || !html.includes("[[")) return [];

  const seen = new Set<string>();
  const hits: WikiLinkHit[] = [];

  /** 深度优先遍历，遇到 SKIP_TAGS 就不往下走。 */
  function walk(node: DomNode): void {
    const tag = node.tagName?.toLowerCase();
    if (tag && SKIP_TAGS.has(tag)) return;

    if (node.nodeName === "#text" && typeof node.value === "string") {
      for (const match of node.value.matchAll(WIKI_LINK)) {
        const raw = match[1];
        const slug = raw?.trim().toLowerCase();
        if (!slug) continue;
        // 同一个 slug 在一篇里出现多次只记一条：反链是「谁指向我」，
        // 不是「指了我几次」。
        if (seen.has(slug)) continue;
        seen.add(slug);
        const label = match[2]?.trim() || raw.trim();
        hits.push({ slug, label });
      }
    }

    for (const child of node.childNodes ?? []) walk(child);
    // parse5 的 fragment 根节点把子节点放在 childNodes 里；
    // template 元素放在 content.childNodes 里，单独走一次。
    for (const child of node.content?.childNodes ?? []) walk(child);
  }

  const fragment = parseFragment(html) as unknown as DomNode;
  walk(fragment);

  return hits;
}
