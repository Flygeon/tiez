import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import {
  Avatar,
  Badge,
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
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useToast,
} from "@flygeon/design-system";
import {
  Bell,
  Activity,
  Medal,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  Coins,
  Flame,
  Hash,
  Home,
  Link2,
  LogIn,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Monitor,
  Moon,
  PenLine,
  Settings,
  Shield,
  Sun,
  TrendingUp,
  Store,
  Trophy,
  Users,
  X,
} from "lucide-react";
import { useLocation } from "preact-iso";
import { useBoards } from "@/features/threads/queries";
import { useSession } from "@/features/auth/session";
import { useCheckIn, useWallet } from "@/features/currency/queries";
import { usePublicConfig, useUnreadMessages } from "@/features/search/queries";
import { useUnreadCount } from "@/features/notifications/queries";
import { useRealtime } from "@/features/realtime/provider";
import { parseNavMenu, resolveNavHref } from "@/lib/nav-menu";
import { getThemePreference, setThemePreference, type ThemePreference } from "@/lib/theme";
import { Footer } from "./footer.tsx";

/** 与 apps/api 的 role 枚举对应。成员是最常见的，所以不显示徽章。 */
const ROLE_LABELS: Record<string, string> = {
  moderator: "维护者",
  admin: "管理员",
  veteran: "资深",
  member: "成员",
};

/** 显示名正好等于角色名时（管理员 · 管理员）只留一个，否则用「显示名 · 角色」。 */
function userMenuTitle(displayName: string, role: string) {
  const roleLabel = ROLE_LABELS[role] ?? role;
  return roleLabel === displayName ? roleLabel : `${displayName} · ${roleLabel}`;
}

/** 外壳只有左侧导航、顶栏、内容区；右栏由各屏通过 rail 插槽传入 */
export function Shell({
  children,
  contentRef,
}: {
  children: ReactNode;
  contentRef?: Ref<HTMLDivElement>;
}) {
  const [collapsed, setCollapsed] = useState(false);
  /** 移动端侧栏是覆盖层抽屉，不占布局宽度；点遮罩、按 Esc 或跳转即收起。 */
  const [isMobile, setIsMobile] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  /** 顶栏搜索框的内容：回车才跳转，不做即时检索（即时检索在 /search 页）。 */
  const [searchDraft, setSearchDraft] = useState("");
  const [themePref, setThemePref] = useState<ThemePreference>(() => getThemePreference());
  const searchRef = useRef<HTMLInputElement>(null);

  function cycleTheme() {
    const next: ThemePreference =
      themePref === "system" ? "light" : themePref === "light" ? "dark" : "system";
    setThemePref(next);
    setThemePreference(next);
  }
  const { data: boards = [] } = useBoards();
  const { data: config } = usePublicConfig();
  const siteTitle = config?.siteTitle ?? "Tiez";
  const siteKeywords = config?.siteKeywords ?? "";
  const logoUrl = config?.logoUrl ?? "";  /** 站点管理员在后台定制的顶栏导航（全站统一，最多两级）。 */
  const navItems = parseNavMenu(config?.navMenu);

  /** 标题只在拿到站点设置后才写，先写默认名会盖掉服务端拼好的站点名，看起来就是闪一下 Tiez */
  useEffect(() => {
    if (!config) return;
    document.title = config.siteTitle;
  }, [config]);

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

  /** 服务端已在 HTML 里写好图标；这里只在用户即时改了设置、拿到新配置后补一刀 */
  useEffect(() => {
    if (!config) return;
    const href = config.faviconUrl || config.logoUrl;
    if (!href) return;
    let link = document.head.querySelector<HTMLLinkElement>("link[rel=\"icon\"]");
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.appendChild(link);
    }
    link.href = href;
  }, [config]);
  /**
   * 移动端横滑开关抽屉：任意位置从左往右滑打开，抽屉开着时从右往左滑收起。
   * 只读不拦（passive，不 preventDefault），纵向滚动照常；还能往左滚的区域（代码块、宽表格）、
   * 输入框和滑块里起手的触摸不算，免得抢走它们自己的横滑。
   */
  useEffect(() => {
    if (!isMobile) return;
    // 横向位移过 56px 且明显比纵向大才算横滑，斜着滚动页面不会误开
    const MIN_DISTANCE = 56;
    let start: { x: number; y: number } | null = null;

    const ownsHorizontalGesture = (target: EventTarget | null): boolean => {
      let el = target instanceof Element ? target : null;
      while (el && el !== document.body) {
        if (el.closest("input, textarea, select, [contenteditable='true'], [role='slider']")) return true;
        // 只看「还能往左滚」：已滚到最左的区域右滑本来就没反应，交给抽屉。
        // 不能只看 overflow-x：overflow-y:auto 的 <main> 会把 overflow-x 也算成 auto
        if (el.scrollLeft > 0 && el.scrollWidth > el.clientWidth) return true;
        el = el.parentElement;
      }
      return false;
    };

    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      start =
        event.touches.length === 1 && touch && !ownsHorizontalGesture(event.target)
          ? { x: touch.clientX, y: touch.clientY }
          : null;
    };

    const onTouchEnd = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      if (!start || !touch) return;
      const dx = touch.clientX - start.x;
      const dy = Math.abs(touch.clientY - start.y);
      start = null;
      if (Math.abs(dx) < MIN_DISTANCE || dy > Math.abs(dx) * 0.6) return;
      if (dx > 0 && !mobileNavOpen) setMobileNavOpen(true);
      if (dx < 0 && mobileNavOpen) setMobileNavOpen(false);
    };

    const onTouchCancel = () => {
      start = null;
    };

    document.addEventListener("touchstart", onTouchStart, { passive: true });
    document.addEventListener("touchend", onTouchEnd, { passive: true });
    document.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onTouchStart);
      document.removeEventListener("touchend", onTouchEnd);
      document.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [isMobile, mobileNavOpen]);

  /** 断点必须与 Tailwind md（768px）对齐，否则 767/768 会同时套两套规则 */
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
        return;
      }
      // 「/」同样聚焦搜索；正在输入时不接管
      const target = event.target as HTMLElement | null;
      const typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  /** 侧栏高亮：exact 用于 "/"，其余按前缀匹配 */
  function isActive(href: string, exact = false): boolean {
    if (exact) return path === href;
    if (path === href) return true;
    return path.startsWith(href + "/");
  }
  // 未读数只对登录用户轮询；未登录时 enabled=false，不发请求。
  const { connected, online } = useRealtime();
  const { data: unread } = useUnreadCount(Boolean(user), connected);
  const unreadCount = unread?.unread ?? 0;
  const { data: unreadMessages } = useUnreadMessages(Boolean(user), connected);
  const unreadMessageCount = unreadMessages?.unread ?? 0;
  const wallet = useWallet(Boolean(user));
  const checkIn = useCheckIn();
  const { toast } = useToast();
  const defaultBalance = wallet.data?.balances[0]?.balance ?? 0;
  const checkInState = wallet.data?.checkIn;

  // 只在刚签到成功那一下播庆祝动效，之后再打开菜单徽章静止显示
  const [justCheckedIn, setJustCheckedIn] = useState(false);

  function handleQuickCheckIn() {
    checkIn.mutate(undefined, {
      onSuccess: (res) => {
        setJustCheckedIn(true);
        toast({
          title: `签到成功 +${res.amount} 积分（连续 ${res.streak} 天）`,
          variant: "success",
        });
      },
    });
  }

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden bg-background text-foreground">
      {/* 遮罩是 aria-hidden 的装饰层，键盘用户靠 Esc 与关闭按钮离开 */}
      {mobileNavOpen ? (
        <div
          aria-hidden
          className="fixed inset-0 z-30 bg-overlay md:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      ) : null}

      {/* 移动端是覆盖层抽屉，收起时 invisible 让链接退出 Tab；桌面端 md:static 回到常驻 */}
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
            {/* 配置未到达且无引导数据时显示骨架，避免先闪现默认名 Tiez */}
            {!config ? (
              <>
                <Skeleton className="size-7 shrink-0 rounded-sm" />
                {!collapsed ? <Skeleton className="h-4 w-20" /> : null}
              </>
            ) : (
              <>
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
              </>
            )}
          </SidebarBrand>
          {/* 抽屉里是「关闭」，桌面端才是「折叠成图标栏」的开关。 */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="收起导航"
            onClick={() => setMobileNavOpen(false)}
            // 与桌面端 SidebarToggle 同尺寸同右距，图标右缘对齐下方计数
            className="ml-auto mr-0.5 md:hidden"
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
              {/* 导航项只放真实存在的路由，点了 404 比没有这一项更糟 */}
              <SidebarItem href="/" icon={<Home />} active={isActive("/", true)}>
                全部主题
              </SidebarItem>
              {user ? (
                <SidebarItem href="/activity" icon={<Activity />} active={isActive("/activity")}>
                  动态
                </SidebarItem>
              ) : null}
              <SidebarItem href="/leaderboard" icon={<Medal />} active={isActive("/leaderboard")}>
                排行榜
              </SidebarItem>
              {user ? (
                <SidebarItem href="/bookmarks" icon={<Bookmark />} active={isActive("/bookmarks")}>
                  收藏
                </SidebarItem>
              ) : null}
              {/* 在线人数来自 SSE presence；未连接时不显示数字，因为「不知道」不等于 0 */}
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
            </SidebarGroupContent>
          </SidebarGroup>

          {/* 桌面端这几项在顶栏用户菜单里；移动端顶栏放不下，平铺进抽屉，一次点击直达 */}
          {user ? (
            <div className="md:hidden">
              <SidebarSeparator />
              <SidebarGroup>
                <SidebarGroupLabel>我的</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarItem
                    href="/notifications"
                    icon={<MessageSquare />}
                    active={isActive("/notifications")}
                    badge={unreadCount > 0 ? String(unreadCount) : undefined}
                    unread={unreadCount > 0}
                  >
                    通知
                  </SidebarItem>
                  <SidebarItem
                    href="/messages"
                    icon={<Mail />}
                    active={isActive("/messages")}
                    badge={unreadMessageCount > 0 ? String(unreadMessageCount) : undefined}
                    unread={unreadMessageCount > 0}
                  >
                    私信
                  </SidebarItem>
                  <SidebarItem href="/trust" icon={<Trophy />} active={isActive("/trust")}>
                    任务与成就
                  </SidebarItem>
                  <SidebarItem href="/shop" icon={<Store />} active={isActive("/shop")}>
                    积分商店
                  </SidebarItem>
                  <SidebarItem href="/settings" icon={<Settings />} active={isActive("/settings")}>
                    个人设置
                  </SidebarItem>
                </SidebarGroupContent>
              </SidebarGroup>
            </div>
          ) : null}

          {/* 顶栏的站点定制导航在移动端隐藏了，这里补上；二级菜单按分组平铺，不在抽屉里再套下拉 */}
          {navItems.length > 0 ? (
            <div className="md:hidden">
              <SidebarSeparator />
              {navItems.map((item) => {
                if (item.children.length === 0) {
                  const href = resolveNavHref(item.href, user?.handle);
                  if (!href) return null;
                  return (
                    <SidebarGroup key={item.id}>
                      <SidebarGroupContent>
                        <SidebarItem href={href} icon={<Link2 />} active={isActive(href, href === "/")}>
                          {item.label}
                        </SidebarItem>
                      </SidebarGroupContent>
                    </SidebarGroup>
                  );
                }
                return (
                  <SidebarGroup key={item.id}>
                    <SidebarGroupLabel>{item.label}</SidebarGroupLabel>
                    <SidebarGroupContent>
                      {item.children.map((child) => {
                        const childHref = resolveNavHref(child.href, user?.handle);
                        if (!childHref) return null;
                        return (
                          <SidebarItem
                            key={child.id}
                            href={childHref}
                            icon={<Link2 />}
                            active={isActive(childHref, childHref === "/")}
                          >
                            {child.label}
                          </SidebarItem>
                        );
                      })}
                    </SidebarGroupContent>
                  </SidebarGroup>
                );
              })}
            </div>
          ) : null}

          <SidebarSeparator />

          <SidebarGroup>
            <SidebarGroupLabel>板块</SidebarGroupLabel>
            <SidebarGroupContent>
              {/* 板块来自接口；加载中不渲染占位项，避免侧栏高度跳动 */}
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

          {/* 管理类入口单独成组：混在「浏览」里会让每次找主题都要先绕过三个后台入口 */}
          {user?.capabilities.includes("moderate") || user?.capabilities.includes("admin_access") ? (
            <>
              <SidebarSeparator />
              <SidebarGroup>
                <SidebarGroupLabel>管理</SidebarGroupLabel>
                <SidebarGroupContent>
                  {/* 只对维护者可见，不是安全边界：后端每个写接口自判权限 */}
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
                  {/* 管理后台按 admin_access 能力出现，不写死 role === "admin" */}
                  {user?.capabilities.includes("admin_access") ? (
                    <SidebarItem href="/admin" icon={<Settings />} active={isActive("/admin")}>
                      管理后台
                    </SidebarItem>
                  ) : null}
                </SidebarGroupContent>
              </SidebarGroup>
            </>
          ) : null}
        </SidebarContent>

        {/* 移动端抽屉底部：身份 + 积分签到 + 退出直接平铺。抽屉里再弹一层下拉要点两次、还会被屏幕底边截断 */}
        <SidebarFooter className="space-y-1 md:hidden">
          {/* 未登录时这里是登录入口而不是灰色占位头像，避免让人以为账号有问题 */}
          {user ? (
            <>
              <div className="flex items-center gap-1">
                <a
                  href={`/u/${user.handle}`}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 py-1.5 transition-colors hover:bg-sidebar-hover"
                >
                  <Avatar
                    name={user.displayName}
                    src={user.avatarUrl ?? undefined}
                    size="md"
                    tone="primary"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-sidebar-foreground">
                      {user.displayName}
                    </span>
                    <span className="block truncate font-mono text-2xs text-sidebar-muted">
                      @{user.handle}
                    </span>
                  </span>
                </a>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="退出登录"
                  onClick={() => void logout()}
                  className="mr-0.5"
                >
                  <LogOut />
                </Button>
              </div>
              {wallet.data?.currencyEnabled ? (
                <div className="flex items-center justify-between gap-3 px-2.5 py-1 text-xs">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-auto px-1 font-mono font-medium"
                    onClick={() => route("/shop")}
                  >
                    <Coins className="size-3.5 text-primary-strong" />
                    {defaultBalance.toLocaleString()} 积分
                  </Button>
                  {checkInState?.enabled ? (
                    checkInState.todayDone ? (
                      <Badge
                        variant="success"
                        size="sm"
                        className={justCheckedIn ? "fds-celebrate" : undefined}
                        onAnimationEnd={(event) => {
                          if (event.animationName === "fds-celebrate-ring") setJustCheckedIn(false);
                        }}
                      >
                        <CheckCircle2 />
                        已签到
                      </Badge>
                    ) : (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={checkIn.isPending}
                        onClick={handleQuickCheckIn}
                      >
                        <Flame />
                        签到
                      </Button>
                    )
                  ) : null}
                </div>
              ) : null}
            </>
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

          {/* 站点定制导航放在搜索框左边，未配置时整块不渲染 */}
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

          {/* 这根撑杆把搜索与右侧操作簇推到右端；窄屏不插，搜索框仍 flex-1 占满中间 */}
          <div className="hidden flex-1 md:block" aria-hidden />

          {/* 顶栏搜索：回车跳 /search 并带上关键词 */}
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
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`切换主题（当前：${themePref === "dark" ? "暗色" : themePref === "light" ? "浅色" : "跟随系统"}）`}
                onClick={cycleTheme}
              >
                {themePref === "dark" ? <Moon /> : themePref === "light" ? <Sun /> : <Monitor />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {themePref === "dark" ? "暗色模式" : themePref === "light" ? "浅色模式" : "跟随系统"}
            </TooltipContent>
          </Tooltip>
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
                  // 绝对定位小圆点不占位，避免顶栏布局跳动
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
            className="sm:min-w-22"
            onClick={() => route("/new")}
          >
            <PenLine />
            <span className="hidden sm:inline">发新帖</span>
          </Button>

          {/* 桌面端用户身份放顶栏右上角，与侧栏抽屉排布一致；移动端不渲染，仍走抽屉底部 */}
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
                    {userMenuTitle(user.displayName, user.role)}
                  </DropdownMenuLabel>
                  {wallet.data?.currencyEnabled ? (
                    <>
                      <DropdownMenuSeparator />
                      <div className="flex items-center justify-between gap-3 px-2 py-1.5 text-xs">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className="h-auto px-1 font-mono font-medium"
                          onClick={() => route("/shop")}
                        >
                          <Coins className="size-3.5 text-primary-strong" />
                          {defaultBalance.toLocaleString()} 积分
                        </Button>
                        {checkInState?.enabled ? (
                          checkInState.todayDone ? (
                            <Badge
                              variant="success"
                              size="sm"
                              className={justCheckedIn ? "fds-celebrate" : undefined}
                              // 弹出比光环先结束，等光环（::after，事件冒泡到本元素）播完再摘类
                              onAnimationEnd={(event) => {
                                if (event.animationName === "fds-celebrate-ring") setJustCheckedIn(false);
                              }}
                            >
                              <CheckCircle2 />
                              已签到
                            </Badge>
                          ) : (
                            <Button
                              type="button"
                              variant="primary"
                              size="xs"
                              disabled={checkIn.isPending}
                              onClick={handleQuickCheckIn}
                            >
                              <Flame className="size-3" />
                              签到
                            </Button>
                          )
                        ) : null}
                      </div>
                    </>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => route("/notifications")}>
                    <MessageSquare />
                    通知{unreadCount > 0 ? ` (${unreadCount})` : ""}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => route("/messages")}>
                    <Mail />
                    私信{unreadMessageCount > 0 ? ` (${unreadMessageCount})` : ""}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => route("/trust")}>
                    <Trophy />
                    任务与成就
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => route("/shop")}>
                    <Store />
                    积分商店
                  </DropdownMenuItem>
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
              <Button
                variant="outline"
                size="sm"
                className="min-w-22"
                onClick={() => route("/login")}
              >
                <LogIn />
                登录
              </Button>
            )}
          </div>
          </div>
        </header>

        {/* main 同时是滚动容器与 flex 列，内容 flex-1 撑开，页脚才贴底而不是飘在半空 */}
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div ref={contentRef} className="flex-1">
            {children}
          </div>
          <Footer />
        </main>
      </div>
    </div>
  );
}

/** 右栏的通用容器：标题用小号等宽，正文是调用方给的组件。 */
export function RailSection({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="font-mono text-2xs text-subtle-foreground">
        {label}
      </h2>
      {children}
      <Separator />
    </section>
  );
}
