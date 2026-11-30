/** 页脚数据模型：解析站点设置里的 JSON，坏数据一律跳过，不让脏记录打崩整站页脚 */

export interface FooterLink {
  label: string;
  href: string;
}

export interface FooterColumn {
  title: string;
  links: FooterLink[];
}

export type FooterIconName =
  | "github"
  | "twitter"
  | "mail"
  | "rss"
  | "link"
  | "globe"
  | "message"
  | "telegram";

export interface FooterSocial {
  icon: FooterIconName;
  label: string;
  href: string;
}

/** 数量上限必须与后端 catalog.ts 一致；后端是硬约束，这里的副本只用于禁用按钮 */
export const FOOTER_MAX_COLUMNS = 5;
export const FOOTER_MAX_LINKS = 12;
export const FOOTER_MAX_SOCIAL = 6;

/** 后台可选的内置页面只列真实存在的路由 */
export const FOOTER_PAGES: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/", label: "首页" },
  { href: "/search", label: "搜索" },
];

/** 图标清单。名字必须与后端 FOOTER_ICON_NAMES 对齐。 */
export const FOOTER_ICON_LABELS: Readonly<Record<FooterIconName, string>> = {
  github: "GitHub",
  twitter: "X / Twitter",
  mail: "邮箱",
  rss: "RSS",
  link: "普通链接",
  globe: "网站",
  message: "论坛私信",
  telegram: "Telegram",
};

export function parseFooterColumns(raw: string | null | undefined): FooterColumn[] {
  const list = safeParseArray(raw);
  const result: FooterColumn[] = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null) continue;
    const node = item as Record<string, unknown>;
    if (typeof node.title !== "string" || node.title.trim().length === 0) continue;
    const links: FooterLink[] = [];
    if (Array.isArray(node.links)) {
      for (const link of node.links) {
        if (typeof link !== "object" || link === null) continue;
        const entry = link as Record<string, unknown>;
        if (typeof entry.label !== "string" || typeof entry.href !== "string") continue;
        if (entry.label.trim().length === 0 || entry.href.length === 0) continue;
        links.push({ label: entry.label, href: entry.href });
      }
    }
    result.push({ title: node.title, links });
  }
  return result;
}

export function parseFooterSocial(raw: string | null | undefined): FooterSocial[] {
  const list = safeParseArray(raw);
  const result: FooterSocial[] = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null) continue;
    const node = item as Record<string, unknown>;
    if (typeof node.icon !== "string" || !(node.icon in FOOTER_ICON_LABELS)) continue;
    if (typeof node.label !== "string" || typeof node.href !== "string") continue;
    if (node.label.trim().length === 0 || node.href.length === 0) continue;
    result.push({ icon: node.icon as FooterIconName, label: node.label, href: node.href });
  }
  return result;
}

function safeParseArray(raw: string | null | undefined): unknown[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  return Array.isArray(parsed) ? parsed : [];
}
