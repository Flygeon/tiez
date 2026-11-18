import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Avatar,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Separator,
  Sidebar,
  SidebarBrand,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarItem,
  SidebarSeparator,
  SidebarToggle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@flygeon/design-system";
import {
  Bell,
  ChevronDown,
  Coins,
  FileText,
  Hash,
  Home,
  LogIn,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  PenLine,
  Search,
  Settings,
  Shield,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { useLocation } from "preact-iso";
import { useBoards } from "@/features/threads/queries";
import { useSession } from "@/features/auth/session";
import { usePublicConfig, useUnreadCount, useUnreadMessages } from "@/features/search/queries";
import { useRealtime } from "@/features/realtime/provider";
import { parseNavMenu, resolveNavHref } from "@/lib/nav-menu";
import { Footer } from "./footer.tsx";

/** 与 apps/api 的 role 枚举对应。成员是最常见的，所以不显示徽章。 */
const ROLE_LABELS: Record<string, string> = {
  moderator: "维护者",
  admin: "管理员",
  veteran: "资深",
  member: "成员",
};

/**
 * 外壳只有三件事：左侧导航、顶栏、内容区。
 * 右栏不是外壳的一部分 —— 它由各屏自己通过 rail 插槽传入，
 * 因为「右栏放什么」是屏幕的决定，不是外壳的决定。
 */
export function Shell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  /**
   * 移动端侧栏是抽屉，不是布局的一部分。
   *
   * 之前侧栏在最窄的屏幕上也占着 w-sidebar（15rem），把它右边的搜索框、
   * 通知与「发新帖」一起挤成一条缝 —— 那些元素不是变小，是根本没法用。
   * 手机上改成覆盖层：不与内容争宽度，点遮罩、按 Esc 或跳转即收起。
   */
  const [isMobile, setIsMobile] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  /** 顶栏搜索框的内容：回车才跳转，不做即时检索（即时检索在 /search 页）。 */
  const [searchDraft, setSearchDraft] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const { data: boards = [] } = useBoards();
  const { data: config } = usePublicConfig();
  const siteTitle = config?.siteTitle ?? "Tiez";
  const siteKeywords = config?.siteKeywords ?? "";
  const logoUrl = config?.logoUrl ?? "";
  const faviconUrl = config?.faviconUrl ?? "";
  /** 站点管理员在后台定制的顶栏导航（全站统一，最多两级）。 */
  const navItems = parseNavMenu(config?.navMenu);

  /**
   * 标签页标题与图标跟着设置走。
   *
   * index.html 里的 <title>Tiez</title> 只管首屏之前那一瞬；
   * 站点改名之后如果只改设置，标签页会一直挂着旧名字。
   * 图标同理：只写死一个 link 的话，换了 favicon 要等用户硬刷新才生效。
   */
  useEffect(() => {
    document.title = siteTitle;
  }, [siteTitle]);

  /** 关键词也来自站点设置：写给搜索引擎看，页面上不出现。 */
  useEffect(() => {
    if (!siteKeywords) return;
    let meta = document.head.querySelector<HTMLMetaElement>("meta[name=\"keywords\"]");
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "keywords";
      document.head.appendChild(meta);
    }
    meta.content = siteKeywords;
  }, [siteKeywords]);

  useEffect(() => {
    if (!faviconUrl) return;
    let link = document.head.querySelector<HTMLLinkElement>("link[rel=\"icon\"]");
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.appendChild(link);
    }
    link.href = faviconUrl;
  }, [faviconUrl]);
  /**
   * 断点与 Tailwind 的 md（768px）对齐。两处不一致的话，侧栏会在 767/768
   * 这一像素上同时按「抽屉」和「常驻」两套规则排版。
   */
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const sync = () => {
      setIsMobile(query.matches);
      if (!query.matches) setMobileNavOpen(false);
    };
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  const { user, logout } = useSession();
  const { route, path } = useLocation();

  // 跳转后抽屉必须收起：否则新页面被遮罩和导航盖着，看起来像「点了没反应」。
  useEffect(() => {
    setMobileNavOpen(false);
  }, [path]);

  // 遮罩是 aria-hidden 的装饰层，键盘用户靠 Esc 与抽屉里的关闭按钮离开。
  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileNavOpen]);

  // 输入框里一直写着 ⌘K，按了就得能用：聚焦顶栏搜索（Mac 与 Windows 都认）。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  /**
   * 侧栏项是否高亮。
   *
   * exact=true 用于 "/" —— 不精确匹配的话根路径会匹配所有页面。
   * 其余情况用前缀匹配，因为 /w/:slug 属于 /w 这一区、/t/:id 属于主题区。
   */
  function isActive(href: string, exact = false): boolean {
    if (exact) return path === href;
    if (path === href) return true;
    return path.startsWith(href + "/");
  }
  // 未读数只对登录用户轮询；未登录时 enabled=false，不发请求。
  const { connected, online } = useRealtime();
  const { data: unread } = useUnreadCount(Boolean(user), connected);
  const unreadCount = unread?.unread ?? 0;
  const { data: unreadMessages } = useUnreadMessages(Boolean(user));
  const unreadMessageCount = unreadMessages?.unread ?? 0;

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden bg-background text-foreground">
      {/*
        抽屉背后的遮罩。z 低于侧栏、高于内容；点它关闭。
        它是纯装饰层，所以 aria-hidden —— 键盘路径是 Esc 与抽屉里的关闭按钮。
      */}
      {mobileNavOpen ? (
        <div
          aria-hidden
          className="fixed inset-0 z-30 bg-overlay md:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      ) : null}

      {/*
        移动端：固定在视口左缘做抽屉，收起时整块平移出屏并 invisible
        （invisible 让它里面的链接退出 Tab 序列，否则键盘焦点会跑到屏幕外）。
        桌面端：md:static 回到 flex 流，恢复侧栏的常驻语义。
        定位类在这里用 twMerge 覆盖组件自带的 relative，不改组件实现。
      */}
      <Sidebar
        collapsed={isMobile ? false : collapsed}
        className={
          "z-40 fixed inset-y-0 left-0 shadow-lg md:static md:z-auto md:shadow-none " +
          (mobileNavOpen
            ? "translate-x-0 visible"
            : "-translate-x-full invisible md:visible md:translate-x-0")
        }
      >
        <SidebarHeader>
          <SidebarBrand>
            {/*
              有 logo 用 logo，没有就用站点名首字母。
              首字母不是占位图：它在没有 logo 的站点上就是品牌本身。
            */}
            {logoUrl ? (
              <img
                src={logoUrl}
                alt=""
                aria-hidden
                className="size-7 shrink-0 rounded-sm object-contain"
              />
            ) : (
              <span
                aria-hidden
                className="grid size-7 shrink-0 place-items-center rounded-sm bg-primary font-mono text-xs font-bold text-primary-foreground"
              >
                {siteTitle.slice(0, 1).toUpperCase()}
              </span>
            )}
            {!collapsed ? (
              <span className="truncate text-sm font-semibold tracking-tight">{siteTitle}</span>
            ) : null}
          </SidebarBrand>
          {/* 抽屉里是「关闭」，桌面端才是「折叠成图标栏」的开关。 */}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="收起导航"
            onClick={() => setMobileNavOpen(false)}
            className="ml-auto md:hidden"
          >
            <X />
          </Button>
          <SidebarToggle
            collapsed={collapsed}
            onClick={() => setCollapsed((value) => !value)}
            className="ml-auto hidden md:inline-flex"
          />
        </SidebarHeader>

        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>浏览</SidebarGroupLabel>
            <SidebarGroupContent>
              {/*
                高亮按当前路径算，不写死。
                之前这里是 active 硬编码在「全部主题」上，所以不论走到哪一页，
                永远只有第一项亮着 —— 侧栏看起来完全没在跟随导航。
                exact 用于根路径：不精确匹配的话 "/" 会匹配一切。
              */}
              <SidebarItem href="/" icon={<Home />} active={isActive("/", true)}>
                全部主题
              </SidebarItem>
              {/*
                这一组只放真实存在的路由。
                早先这里有「最新 / 我参与的 / 标签」三项 —— 它们是设计预览稿里的占位，
                spec 7.1 的路由表里没有对应页面，点下去全是 404。
                一个导航项只要存在，用户就会点；点了 404 比没有这一项更糟。
              */}
              <SidebarItem
                active={isActive("/notifications")}
                href="/notifications"
                icon={<MessageSquare />}
                badge={unreadCount > 0 ? String(unreadCount) : undefined}
                unread={unreadCount > 0}
              >
                通知
              </SidebarItem>
              <SidebarItem
                active={isActive("/messages")}
                href="/messages"
                icon={<Mail />}
                badge={unreadMessageCount > 0 ? String(unreadMessageCount) : undefined}
                unread={unreadMessageCount > 0}
              >
                私信
              </SidebarItem>
              <SidebarItem href="/w" icon={<FileText />} active={isActive("/w")}>
                条目
              </SidebarItem>
              {/*
                钱包只在积分开着且已登录时出现：没登录的人点进去只会看到空钱包，
                而关掉积分系统的站点不该留一个永远空着的入口。
              */}
              {user && config?.currencyEnabled ? (
                <SidebarItem href="/wallet" icon={<Coins />} active={isActive("/wallet")}>
                  钱包
                </SidebarItem>
              ) : null}
              <SidebarItem href="/search" icon={<Search />} active={isActive("/search")}>
                搜索
              </SidebarItem>
              {/*
                成员项指向自己的主页。在线人数保留在 badge 上 ——
                它是 SSE 的 presence 事件给的，SSE 没连上时不显示数字：
                显示 0 会让人以为没人在线，而实际情况是「我们不知道」。
              */}
              {user ? (
                <SidebarItem
                  active={isActive("/u/" + user.handle, true)}
                  href={`/u/${user.handle}`}
                  icon={<Users />}
                  badge={connected && online.length > 0 ? String(online.length) : undefined}
                  unread={connected && online.length > 0}
                >
                  我的主页
                </SidebarItem>
              ) : null}
              {/*
                治理台入口只对维护者出现。
                这不是安全边界（后端每个写接口都自己判权限），
                只是不给普通用户看一个点进去必然被拒的菜单。
              */}
              {user?.capabilities.includes("moderate") ? (
                <>
                  <SidebarItem href="/moderation" icon={<Shield />} active={isActive("/moderation")}>
                    治理台
                  </SidebarItem>
                  <SidebarItem href="/insights" icon={<TrendingUp />} active={isActive("/insights")}>
                    度量
                  </SidebarItem>
                </>
              ) : null}
              {/*
                管理后台按能力出现，不再写死 role === "admin"：
                管理员可以把单项后台权限授予某个成员，那时他也该看到这个入口。
                与上面一样，这只是菜单可见性，后端每个端点仍各自查权限。
              */}
              {user?.capabilities.includes("admin_access") ? (
                <SidebarItem href="/admin" icon={<Settings />} active={isActive("/admin")}>
                  管理后台
                </SidebarItem>
              ) : null}
            </SidebarGroupContent>
          </SidebarGroup>

          <SidebarSeparator />

          <SidebarGroup>
            <SidebarGroupLabel>板块</SidebarGroupLabel>
            <SidebarGroupContent>
              {/*
                板块来自接口而不是写死。写死的那一版在新增板块后不会变，
                而「导航里没有这个板块」和「这个板块没有帖子」看起来是同一件事。
                加载中不渲染占位项：侧栏高度跳动比晚半拍出现更难受。
              */}
              {boards.map((board) => (
                <SidebarItem
                  key={board.id}
                  active={isActive("/b/" + board.slug, true)}
                  href={`/b/${board.slug}`}
                  icon={<Hash />}
                  badge={String(board.threadCount)}
                >
                  {board.name}
                </SidebarItem>
              ))}
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        {/* 桌面端用户身份移到顶栏右上角，这里只给移动端抽屉用。 */}
        <SidebarFooter className="md:hidden">
          {/*
            未登录时这里是一个「登录」入口，不是一张灰色的占位头像。
            两者在视觉上都在同一个位置，但后者会让人以为「我的账号出了问题」。
          */}
          {user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto w-full justify-start gap-2 rounded-md px-1.5 py-1.5 text-left hover:bg-sidebar-hover"
                >
                  <Avatar
                    name={user.displayName}
                    src={user.avatarUrl ?? undefined}
                    size="md"
                    tone="primary"
                  />
                  {!collapsed ? (
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-sidebar-foreground">
                        {user.displayName}
                      </span>
                      <span className="block truncate font-mono text-2xs text-sidebar-muted">
                        @{user.handle}
                      </span>
                    </span>
                  ) : null}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="top">
                <DropdownMenuLabel>
                  {user.displayName} · {ROLE_LABELS[user.role] ?? user.role}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {/*
                  菜单项没有 href —— 它是 button 语义（role="menuitem"），
                  所以跳转调 route()，而不是让浏览器整页刷新。
                */}
                <DropdownMenuItem onSelect={() => route("/settings")}>
                  <Settings />
                  个人设置
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void logout()}>
                  <LogOut />
                  退出登录
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <SidebarItem href="/login" icon={<LogIn />}>
              登录
            </SidebarItem>
          )}
        </SidebarFooter>
      </Sidebar>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3 md:gap-3 md:px-6">
          {/* 手机上侧栏是抽屉，没有这个入口就没有导航。 */}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="打开导航"
            onClick={() => setMobileNavOpen(true)}
            className="md:hidden"
          >
            <Menu />
          </Button>

          {/*
            站点定制导航：管理员在后台配的顶级项 + 二级菜单。放在搜索框左边，
            没有配置项时整块不渲染，顶栏保持原样。窄屏靠 overflow-x-auto 横向滚动，
            不挤掉右侧的操作按钮。
          */}
          {navItems.length > 0 ? (
            <nav aria-label="快捷导航" className="hidden min-w-0 items-center gap-1 overflow-x-auto md:flex">
              {navItems.map((item) => {
                const href = resolveNavHref(item.href, user?.handle);
                if (!href) return null;
                if (item.children.length === 0) {
                  const active = isActive(href, href === "/");
                  return (
                    <a
                      key={item.id}
                      href={href}
                      className={
                        "shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm transition-colors hover:bg-accent " +
                        (active ? "font-medium text-foreground" : "text-muted-foreground")
                      }
                    >
                      {item.label}
                    </a>
                  );
                }
                return (
                  <DropdownMenu key={item.id}>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="sm" className="shrink-0 gap-1 whitespace-nowrap">
                        {item.label}
                        <ChevronDown />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" side="bottom">
                      {item.children.map((child) => {
                        const childHref = resolveNavHref(child.href, user?.handle);
                        if (!childHref) return null;
                        return (
                          <DropdownMenuItem key={child.id} onSelect={() => route(childHref)}>
                            {child.label}
                          </DropdownMenuItem>
                        );
                      })}
                    </DropdownMenuContent>
                  </DropdownMenu>
                );
              })}
            </nav>
          ) : null}

          {/* 把搜索与右侧操作簇一起推到顶栏右端；左侧留给定制菜单。窄屏不插这根撑杆，
              搜索框仍 flex-1 占满中间。 */}
          <div className="hidden flex-1 md:block" aria-hidden />

          {/*
            顶栏搜索：回车跳 /search 并带上关键词。被定制菜单与右侧操作簇夹在中间，
            ml-auto 把右侧操作推到边缘，搜索框自动吃掉中间剩余宽度。
          */}
          <form
            role="search"
            className="relative min-w-0 flex-1 md:w-80 md:flex-none"
            onSubmit={(event) => {
              event.preventDefault();
              const next = searchDraft.trim();
              route(next ? `/search?q=${encodeURIComponent(next)}` : "/search");
            }}
          >
            <Input
              ref={searchRef}
              value={searchDraft}
              aria-label="搜索"
              placeholder="搜索主题、成员、标签"
              className="h-9 pl-8 pr-9 font-sans text-sm"
              onInput={(event) => setSearchDraft((event.target as HTMLInputElement).value)}
            />
            <svg
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-subtle-foreground"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded-xs bg-muted px-1 py-0.5 font-mono text-2xs text-subtle-foreground md:block">
              ⌘K
            </kbd>
          </form>

          <div className="ml-auto flex items-center gap-2 md:gap-3">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={unreadCount > 0 ? `通知，${unreadCount} 条未读` : "通知"}
                onClick={() => route("/notifications")}
                className="relative"
              >
                <Bell />
                {unreadCount > 0 ? (
                  // 用绝对定位的小圆点，不占位：它在有未读时出现，
                  // 否则顶栏的布局会因为多一个元素而左右跳一下。
                  <span
                    aria-hidden
                    className="absolute right-1 top-1 size-1.5 rounded-full bg-primary"
                  />
                ) : null}
              </Button>
            </TooltipTrigger>
            <TooltipContent>通知</TooltipContent>
          </Tooltip>

          <Button
            variant="primary"
            size="sm"
            aria-label="发新帖"
            onClick={() => route("/new")}
          >
            <PenLine />
            <span className="hidden sm:inline">发新帖</span>
          </Button>

          {/* 桌面端用户身份：与侧栏抽屉里的排布一致（头像 + 显示名 / @handle），
              从左上空白移到右上角，把空着的顶栏右侧填满。移动端不渲染，仍走抽屉底部。 */}
          <div className="hidden items-center gap-2 md:flex">
            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-auto justify-start gap-2 rounded-md px-1.5 py-1 text-left hover:bg-accent"
                  >
                    <Avatar
                      name={user.displayName}
                      src={user.avatarUrl ?? undefined}
                      size="sm"
                      tone="primary"
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-foreground">
                        {user.displayName}
                      </span>
                      <span className="block truncate font-mono text-2xs text-subtle-foreground">
                        @{user.handle}
                      </span>
                    </span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="bottom">
                  <DropdownMenuLabel>
                    {user.displayName} · {ROLE_LABELS[user.role] ?? user.role}
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => route("/settings")}>
                    <Settings />
                    个人设置
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void logout()}>
                    <LogOut />
                    退出登录
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button variant="outline" size="sm" onClick={() => route("/login")}>
                <LogIn />
                登录
              </Button>
            )}
          </div>
          </div>
        </header>

        {/*
          main 是滚动容器，同时是 flex 列：
          内容区用 flex-1 吃掉剩余高度，页脚就贴在这一屏的底部 ——
          否则内容比视口矮时（比如条目页只有一个空状态），页脚会紧跟内容，
          下方留下一大片与页脚同色的空白，看起来像页脚飘在半空中。
        */}
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="flex-1">{children}</div>
          <Footer />
        </main>
      </div>
    </div>
  );
}

/** 右栏的通用容器：标题用小号等宽大写，正文是调用方给的组件。 */
export function RailSection({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="font-mono text-2xs uppercase tracking-widest text-subtle-foreground">
        {label}
      </h2>
      {children}
      <Separator />
    </section>
  );
}
