import { useMemo } from "react";

/**
 * 把正文里的 [[slug]] 渲染成链接。
 *
 * **用浏览器原生的 DOMParser，不用正则切 HTML**（准则十三）：
 * 正则在 `<a title="[[x]]">` 这种属性值上会误伤，在注释里也会；
 * DOMParser 是真正的解析器，它给出的是一棵树，我们只改文本节点。
 *
 * 目标不存在时渲染成「缺失链接」样式（虚线下划线），点进去是创建页 ——
 * 这与设计系统 WikiLink 的 missing 语义一致，只是这里由 HTML 承载。
 */

/** 这些标签里的 [[...]] 不算链接（是示例代码）。 */
const SKIP_TAGS = new Set(["code", "pre", "script", "style"]);
const WIKI_LINK = /\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]/g;

export interface RenderOptions {
  /** slug → 是否存在。不存在时渲染成 missing 状态。 */
  exists: (slug: string) => boolean;
}

export function useRenderedBody(bodyHtml: string, exists: (slug: string) => boolean): string {
  return useMemo(() => renderBody(bodyHtml, exists), [bodyHtml, exists]);
}

export function renderBody(bodyHtml: string, exists: (slug: string) => boolean): string {
  if (!bodyHtml.includes("[[")) return bodyHtml;

  const doc = new DOMParser().parseFromString(bodyHtml, "text/html");

  function walk(node: Node): void {
    const el = node as Element;
    if (el.tagName && SKIP_TAGS.has(el.tagName.toLowerCase())) return;

    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? "";
      if (!text.includes("[[")) return;

      const fragment = doc.createDocumentFragment();
      let cursor = 0;
      for (const match of text.matchAll(WIKI_LINK)) {
        const index = match.index ?? 0;
        if (index > cursor) {
          fragment.append(text.slice(cursor, index));
        }
        const rawSlug = (match[1] ?? "").trim();
        const slug = rawSlug.toLowerCase();
        const label = (match[2] ?? rawSlug).trim();

        const anchor = doc.createElement("a");
        anchor.textContent = label;
        if (exists(slug)) {
          anchor.className = "tiez-wikilink";
          anchor.setAttribute("href", `/w/${slug}`);
        } else {
          // 缺失链接：虚线下划线 + 点进去是创建页。
          anchor.className = "tiez-wikilink-missing";
          anchor.setAttribute("href", `/w/${slug}?create=1`);
          anchor.setAttribute("title", `条目 ${slug} 还不存在`);
        }
        fragment.append(anchor);
        cursor = index + match[0].length;
      }
      if (cursor < text.length) fragment.append(text.slice(cursor));

      node.parentNode?.replaceChild(fragment, node);
      return;
    }

    // 复制一份子节点再遍历：遍历中会替换文本节点，边遍历边改会漏节点。
    for (const child of [...node.childNodes]) walk(child);
  }

  walk(doc.body);
  return doc.body.innerHTML;
}

/**
 * 缺省解析器：所有 slug 都当作「存在」。
 *
 * 用在没有反链数据的场合（比如嵌入页）。
 * 结果是所有链接都渲染成正常样式 —— 点进去由条目详情页决定是不是 404，
 * 那比在这里猜一个「可能不存在」更诚实。
 */
export const assumeExists = (): boolean => true;