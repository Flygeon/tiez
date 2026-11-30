import { readFileSync, statSync } from "node:fs";
import { defaultTreeAdapter, parse, serialize, type DefaultTreeAdapterTypes } from "parse5";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

export interface IndexMeta {
  siteTitle: string;
  pageTitle?: string;
  description?: string;
  /** 站点 Logo，PWA 清单与 Apple 触屏图标用 */
  logoUrl?: string;
  /** 标签页图标；留空时退回站内默认 favicon */
  faviconUrl?: string;
  boot?: unknown;
}

function makeElement(
  head: Element,
  tagName: "meta" | "link",
  attrs: Array<{ name: string; value: string }>,
): void {
  const element: Element = {
    nodeName: tagName,
    tagName,
    namespaceURI: head.namespaceURI,
    attrs,
    childNodes: [],
    parentNode: head,
  };
  head.childNodes.push(element);
}

function appendMeta(head: Element, nameAttr: "name" | "property", nameVal: string, content: string): void {
  makeElement(head, "meta", [
    { name: nameAttr, value: nameVal },
    { name: "content", value: content },
  ]);
}

/** 清单版本号：只要 URL 变了就换，不做密码学用途 */
function simpleHash(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

/** 把 <title>、atom 链接与 SEO meta 换成站点与当前页面信息；index.html 变了就重读并清缓存 */
export function createIndexRenderer(indexPath: string): (meta: string | IndexMeta) => string {
  let cachedMtimeMs = -1;
  let source = "";
  const cache = new Map<string, string>();

  function patch(node: Node, meta: IndexMeta): void {
    const element = node as Element;
    const fullTitle = meta.pageTitle ? `${meta.pageTitle} - ${meta.siteTitle}` : meta.siteTitle;
    if (element.tagName === "title") {
      element.childNodes = [defaultTreeAdapter.createTextNode(fullTitle)];
      return;
    }
    if (
      element.tagName === "link" &&
      element.attrs.some((attr) => attr.name === "rel" && attr.value.includes("alternate"))
    ) {
      for (const attr of element.attrs) if (attr.name === "title") attr.value = meta.siteTitle;
    }
    if (element.tagName === "link") {
      const rel = element.attrs.find((attr) => attr.name === "rel")?.value ?? "";
      // 标签页图标在服务端就写好：浏览器只在解析 HTML 那一下去看 favicon，等前端拿到配置再改，已经晚了
      if (rel.includes("icon") && !rel.includes("apple")) {
        // 用后端现转的 PNG：上传的 WebP / SVG 有些浏览器不认作文本标签页图标
        if (meta.logoUrl || meta.faviconUrl) {
          for (const attr of element.attrs) {
            if (attr.name === "href") attr.value = "/site-icon-192.png";
            if (attr.name === "type") attr.value = "image/png";
          }
        }
      }
      if (rel.includes("apple-touch-icon") && meta.logoUrl) {
        for (const attr of element.attrs) if (attr.name === "href") attr.value = "/site-icon-192.png";
      }
      if (rel.includes("manifest") && (meta.logoUrl || meta.faviconUrl)) {
        // 清单要带版本参数：同一个 URL 内容变了浏览器不一定重新拉，换 Logo 后安装图标不会更新
        const version = simpleHash(meta.logoUrl || meta.faviconUrl || "");
        for (const attr of element.attrs) if (attr.name === "href") attr.value = `/manifest.webmanifest?v=${version}`;
      }
      return;
    }
    if (element.tagName === "head") {
      appendMeta(element, "property", "og:title", fullTitle);
      if (meta.description) {
        appendMeta(element, "name", "description", meta.description);
        appendMeta(element, "property", "og:description", meta.description);
      }
      if (meta.boot !== undefined) {
        appendMeta(element, "name", "tiez-boot", JSON.stringify(meta.boot));
      }
    }
    for (const child of element.childNodes ?? []) patch(child, meta);
  }

  return (rawMeta) => {
    const meta: IndexMeta = typeof rawMeta === "string" ? { siteTitle: rawMeta } : rawMeta;
    const mtimeMs = statSync(indexPath).mtimeMs;
    if (mtimeMs !== cachedMtimeMs) {
      cachedMtimeMs = mtimeMs;
      source = readFileSync(indexPath, "utf8");
      cache.clear();
    }
    const bootStr = meta.boot !== undefined ? JSON.stringify(meta.boot) : "";
    const cacheKey = `${meta.siteTitle}\0${meta.pageTitle ?? ""}\0${meta.description ?? ""}\0${meta.faviconUrl ?? ""}\0${meta.logoUrl ?? ""}\0${bootStr}`;
    const hit = cache.get(cacheKey);
    if (hit !== undefined) return hit;
    const document = parse(source);
    patch(document as unknown as Node, meta);
    const html = serialize(document);
    if (cache.size > 500) cache.clear();
    cache.set(cacheKey, html);
    return html;
  };
}
