/**
 * 页脚的数据模型与解析。
 *
 * 站点设置里存的是 JSON 字符串（site.footerColumns / site.footerSocial），
 * 这里负责把它们解析成前端直接能渲染的结构，并给出后台编辑器可选的内置页面
 * 与图标清单。admin 编辑器与 shell 的渲染都从这里取定义，避免两端各写一份。
 *
 * 解析一律「坏数据就跳过」，不让一条脏记录把整站页脚打崩 ——
 * 服务端已经校验过，但历史数据与将来的放宽都可能留下不合规的项。
 */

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

/**
 * 数量上限，与后端 catalog.ts 的 FOOTER_MAX_COLUMNS / FOOTER_MAX_LINKS / FOOTER_MAX_SOCIAL 一致。
 *
 * 后端是硬约束（接口可以被直接调用），这里的副本只用来禁用「添加」按钮。
 * 两侧必须同步改，否则会出现「能点但保存失败」。
 */
export const FOOTER_MAX_COLUMNS = 5;
export const FOOTER_MAX_LINKS = 12;
export const FOOTER_MAX_SOCIAL = 6;

/**
 * 后台可选的内置页面。
 *
 * 只列真实存在的路由 —— 页脚里挂一个 404 比不挂更糟。
 * 想要「关于」「隐私政策」这类页面，用「自定义链接」指向外部文档，
 * 或者先建好对应路由再加进来。
 */
export const FOOTER_PAGES: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/", label: "首页" },
  { href: "/w", label: "条目" },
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
