/**
 * 顶栏可定制导航菜单的共享数据模型。
 *
 * 站点设置里存的是一段 JSON 字符串（site.navMenu），这里负责把它解析成
 * 前端能直接渲染的树，并给出「可被选进菜单的站内页面」清单。admin 的菜单编辑器
 * 与 shell 的渲染都从这里取定义，避免两端各写一份页面名单而对不上。
 *
 * 只做两级：顶级项 + 可选子项。更深的层级编辑器不产生，解析时也一律丢弃。
 */

export interface NavMenuItem {
  id: string;
  label: string;
  /** 站内路径（/...）或特殊令牌 @me（当前用户主页）。 */
  href: string;
  children: NavMenuItem[];
}

/**
 * 菜单数量上限，与后端 catalog.ts 的 NAV_MENU_MAX_ITEMS / NAV_MENU_MAX_CHILDREN 一致。
 *
 * 后端是硬约束（接口可以直接被调用），这里的副本只用于禁用「添加」按钮。
 * 两侧数值必须同步改，否则会出现「能点但保存失败」。
 */
export const NAV_MENU_MAX_ITEMS = 8;
export const NAV_MENU_MAX_CHILDREN = 8;

/** 固定可选的站内页面。板块由接口单独提供，不在这里写死。 */
export const NAV_PAGES: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/", label: "首页" },
  { href: "/w", label: "条目" },
  { href: "/search", label: "搜索" },
  { href: "/notifications", label: "通知" },
  { href: "/messages", label: "私信" },
  { href: "@me", label: "我的主页" },
];

/** 把设置里的 JSON 字符串解析成菜单树。任何非法结构都安全降级为空，不让顶栏崩掉。 */
export function parseNavMenu(raw: string | null | undefined): NavMenuItem[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const normalize = (value: unknown, fallbackKey: string): NavMenuItem | null => {
    if (typeof value !== "object" || value === null) return null;
    const node = value as Record<string, unknown>;
    if (typeof node.label !== "string" || node.label.trim().length === 0) return null;
    if (typeof node.href !== "string" || node.href.length === 0) return null;
    const children = Array.isArray(node.children)
      ? node.children
          .map((child, index) => normalize(child, fallbackKey + "-" + index))
          .filter((item): item is NavMenuItem => item !== null)
      : [];
    return {
      id: typeof node.id === "string" && node.id ? node.id : fallbackKey,
      label: node.label,
      href: node.href,
      children,
    };
  };

  return parsed
    .map((item, index) => normalize(item, "nav-" + index))
    .filter((item): item is NavMenuItem => item !== null);
}

/** 把 @me 令牌换成当前用户的真实主页路径；其余路径原样返回。 */
export function resolveNavHref(href: string, handle: string | undefined): string | null {
  if (href === "@me") return handle ? "/u/" + handle : null;
  return href;
}
