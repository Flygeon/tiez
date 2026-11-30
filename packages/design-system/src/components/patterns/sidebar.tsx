import * as React from "react";
import { ChevronDown, PanelLeftClose, PanelLeft } from "lucide-react";
import { cn } from "../../lib/utils";

/** 全部走 --sidebar-* token；折叠态、选中项、分组展开都是受控 props，组件纯展示 */

/* ---------- Context ---------- */

interface SidebarContextValue {
  collapsed: boolean;
  /** 登记当前选中项，供根节点画一条可滑动的浮动高亮，而非每项自切背景 */
  setActiveItem: (el: HTMLElement | null, token: symbol) => void;
}

const SidebarContext = React.createContext<SidebarContextValue>({
  collapsed: false,
  setActiveItem: () => {},
});

function useSidebar() {
  return React.useContext(SidebarContext);
}

/* ---------- Root ---------- */

export interface SidebarProps extends React.HTMLAttributes<HTMLElement> {
  /** Rail mode: hides all text labels and shows icons only. */
  collapsed?: boolean;
  /** Rail width (CSS length). Defaults to the --spacing-sidebar-rail token. */
  railWidth?: string;
}

export const Sidebar = React.forwardRef<HTMLElement, SidebarProps>(
  ({ collapsed = false, railWidth, className, children, style, ...props }, ref) => {
    const asideRef = React.useRef<HTMLElement | null>(null);
    const indicatorRef = React.useRef<HTMLSpanElement | null>(null);
    const activeItemRef = React.useRef<HTMLElement | null>(null);
    const activeTokenRef = React.useRef<symbol | null>(null);

    // 高亮位置依赖布局（滚动/缩放/折叠），故命令式更新，不触发重渲染
    const placeIndicator = React.useCallback(() => {
      const aside = asideRef.current;
      const indicator = indicatorRef.current;
      if (!aside || !indicator) return;
      const el = activeItemRef.current;
      if (!el || collapsed || !el.isConnected) {
        indicator.style.opacity = "0";
        return;
      }
      const asideBox = aside.getBoundingClientRect();
      const itemBox = el.getBoundingClientRect();
      indicator.style.transform =
        `translate(${itemBox.left - asideBox.left}px, ${itemBox.top - asideBox.top}px)`;
      indicator.style.width = `${itemBox.width}px`;
      indicator.style.height = `${itemBox.height}px`;
      indicator.style.opacity = "1";
    }, [collapsed]);

    const setActiveItem = React.useCallback(
      (el: HTMLElement | null, token: symbol) => {
        if (el) {
          activeItemRef.current = el;
          activeTokenRef.current = token;
        } else if (activeTokenRef.current === token) {
          activeItemRef.current = null;
          activeTokenRef.current = null;
        }
        placeIndicator();
      },
      [placeIndicator],
    );

    // 页面缩放、页面滚动或内层滚动（capture 捕获嵌套滚动容器）时高亮贴着项走
    React.useEffect(() => {
      placeIndicator();
      const aside = asideRef.current;
      if (!aside) return;
      const observer =
        typeof ResizeObserver === "undefined" ? null : new ResizeObserver(placeIndicator);
      observer?.observe(aside);
      window.addEventListener("resize", placeIndicator);
      aside.addEventListener("scroll", placeIndicator, true);
      // 入场与逐项动画在测量后移动盒子（stagger 偏移 -10px），故动画结束再测
      aside.addEventListener("animationend", placeIndicator, true);
      aside.addEventListener("transitionend", placeIndicator, true);
      return () => {
        observer?.disconnect();
        window.removeEventListener("resize", placeIndicator);
        aside.removeEventListener("scroll", placeIndicator, true);
        aside.removeEventListener("animationend", placeIndicator, true);
        aside.removeEventListener("transitionend", placeIndicator, true);
      };
    }, [placeIndicator]);

    // 首帧抑制滑动，让高亮就地出现而不是从左上角飞入
    React.useEffect(() => {
      const indicator = indicatorRef.current;
      if (!indicator) return;
      const raf = requestAnimationFrame(() =>
        indicator.classList.add("fds-sidebar-indicator--ready"),
      );
      return () => cancelAnimationFrame(raf);
    }, []);

    const setRefs = (node: HTMLElement | null) => {
      asideRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    };

    return (
      <SidebarContext.Provider value={{ collapsed, setActiveItem }}>
        <aside
          ref={setRefs}
          data-collapsed={collapsed ? "" : undefined}
          aria-label="主导航"
          className={cn(
            "fds-sidebar-shell relative flex h-full flex-col overflow-hidden border-r border-sidebar-border",
            "bg-sidebar text-sidebar-foreground",
            // Tailwind v4 的 translate-x-* 写独立属性 translate 而非 transform；visibility 也须入过渡列表，否则滑一半就被隐藏
            "transition-[width,translate,visibility] duration-[var(--duration-base)] ease-[var(--ease-out-quad)]",
            "motion-reduce:transition-none",
            collapsed ? "w-sidebar-rail" : "w-sidebar",
            className,
          )}
          style={collapsed && railWidth ? { ...style, width: railWidth } : style}
          {...props}
        >
          <span
            ref={indicatorRef}
            aria-hidden
            className="fds-sidebar-indicator pointer-events-none absolute left-0 top-0 z-0 rounded-md bg-sidebar-active"
          />
          {children}
        </aside>
      </SidebarContext.Provider>
    );
  },
);
Sidebar.displayName = "Sidebar";

/* ---------- Header / toggle ---------- */

export const SidebarHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    // 内边距与 SidebarContent 同为 px-2，品牌与开关各自再补到 18px，和下方图标、计数同一条竖线
    className={cn("relative flex h-14 shrink-0 items-center gap-2 px-2", className)}
    {...props}
  />
));
SidebarHeader.displayName = "SidebarHeader";

export interface SidebarToggleProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  collapsed?: boolean;
}

export const SidebarToggle = React.forwardRef<HTMLButtonElement, SidebarToggleProps>(
  ({ collapsed = false, className, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}
      aria-expanded={!collapsed}
      className={cn(
        // 32px 按钮里 16px 图标内缩 8px，再加 mr-0.5：图标右缘距侧栏 18px，与计数、未读点对齐；
        // 折叠成 52px 图标栏时按钮恰好居中
        "mr-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md",
        "text-sidebar-muted transition-colors duration-[var(--duration-fast)]",
        "hover:bg-sidebar-hover hover:text-sidebar-foreground",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        "relative [&_svg]:absolute [&_svg]:size-4",
        className,
      )}
      {...props}
    >
      <PanelLeftClose
        aria-hidden
        className={cn("fds-sidebar-toggle-glyph", collapsed && "fds-sidebar-toggle-glyph--off")}
      />
      <PanelLeft
        aria-hidden
        className={cn("fds-sidebar-toggle-glyph", !collapsed && "fds-sidebar-toggle-glyph--off")}
      />
    </button>
  ),
);
SidebarToggle.displayName = "SidebarToggle";

export const SidebarBrand = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        // px-2.5 与 SidebarItem 一致：标志左缘落在导航图标那条竖线上
        "fds-sidebar-brand flex min-w-0 items-center gap-2 px-2.5",
        className,
      )}
      {...props}
  />
));
SidebarBrand.displayName = "SidebarBrand";

/* ---------- Body / group ---------- */

export const SidebarContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "scrollbar-thin flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden px-2 py-2",
      className,
    )}
    {...props}
  />
));
SidebarContent.displayName = "SidebarContent";

export const SidebarGroup = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("py-1.5", className)} {...props} />
));
SidebarGroup.displayName = "SidebarGroup";

export interface SidebarGroupLabelProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Omit for a plain, non-collapsible label. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Optional trailing action (e.g. an "edit" pencil). */
  action?: React.ReactNode;
}

export const SidebarGroupLabel = React.forwardRef<
  HTMLButtonElement,
  SidebarGroupLabelProps
>(({ open, onOpenChange, action, children, className, ...props }, ref) => {
  const { collapsed } = useSidebar();
  const collapsible = typeof open === "boolean";

  // 折叠态没位置放展开控件，标签只剩占位；也不画细线，分组分隔由作者传 SidebarSeparator
  if (collapsed) {
    return <div className="fds-sidebar-rule my-1.5 h-px" aria-hidden />;
  }

  return (
    <div className="fds-sidebar-group-label group/label flex items-center gap-1 px-2.5 py-1">
      <button
        ref={ref}
        type="button"
        disabled={!collapsible}
        aria-expanded={collapsible ? open : undefined}
        onClick={() => collapsible && onOpenChange?.(!open)}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1.5 text-left",
          "font-mono text-2xs font-medium",
          "text-sidebar-muted transition-colors hover:text-sidebar-foreground",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          "disabled:cursor-default disabled:hover:text-sidebar-muted",
          className,
        )}
        {...props}
      >
        {collapsible ? (
          <ChevronDown
            aria-hidden
            className={cn(
              "size-3 shrink-0 transition-transform duration-[var(--duration-fast)]",
              !open && "-rotate-90",
            )}
          />
        ) : null}
        <span className="truncate">{children}</span>
      </button>
      {action ? (
        <span className="flex shrink-0 items-center opacity-0 transition-opacity group-hover/label:opacity-100 focus-within:opacity-100">
          {action}
        </span>
      ) : null}
    </div>
  );
});
SidebarGroupLabel.displayName = "SidebarGroupLabel";

export const SidebarGroupContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { open?: boolean }
>(({ open = true, className, ...props }, ref) => {
  const { collapsed } = useSidebar();
  return (
    <div
      ref={ref}
      // 折叠分组只属宽侧栏：rail 里永远显示全部项，否则收起的分组只剩标签细线
      hidden={!open && !collapsed}
      className={cn("fds-sidebar-stagger mt-0.5 space-y-0.5", className)}
      {...props}
    />
  );
});
SidebarGroupContent.displayName = "SidebarGroupContent";

/* ---------- Item ---------- */

export interface SidebarItemProps
  extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  icon?: React.ReactNode;
  /** Renders the active tint + left accent bar + aria-current. */
  active?: boolean;
  /** Small trailing count / shortcut. */
  badge?: React.ReactNode;
  /** Blue unread dot, as in Discourse category lists. */
  unread?: boolean;
  /** 可选的数据驱动图标色（如宿主分类色），只染图标，默认继承文字色 */
  iconColor?: string;
}

export const SidebarItem = React.forwardRef<HTMLAnchorElement, SidebarItemProps>(
  ({ icon, active = false, badge, unread = false, iconColor, children, className, ...props }, ref) => {
    const { collapsed, setActiveItem } = useSidebar();
    const localRef = React.useRef<HTMLAnchorElement | null>(null);
    const token = React.useRef(Symbol("sidebar-item")).current;

    // 把本项登记给根节点，共享高亮才能滑过来；只有自己仍是登记项时才释放
    React.useEffect(() => {
      if (active) setActiveItem(localRef.current, token);
      else setActiveItem(null, token);
    }, [active, setActiveItem, token]);

    const setRefs = (node: HTMLAnchorElement | null) => {
      localRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    };

    return (
      <a
        ref={setRefs}
        aria-current={active ? "page" : undefined}
        title={collapsed ? (typeof children === "string" ? children : undefined) : undefined}
        className={cn(
          "group/item relative z-[1] flex h-9 items-center gap-2.5 rounded-md px-2.5",
          "text-sm text-sidebar-foreground",
          // press 自带过渡列表（transform + 颜色 + 背景），再加 transition-colors 会覆盖 transform
          "press",
          "hover:bg-sidebar-hover",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active && "font-medium text-sidebar-active-foreground",
          collapsed && "justify-center px-0",
          className,
        )}
        {...props}
      >
        {active ? (
          <span
            aria-hidden
            className="fds-sidebar-accent absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r-full bg-sidebar-accent-bar"
          />
        ) : null}
        {icon ? (
          <span
            className={cn(
              "flex size-4 shrink-0 items-center justify-center [&_svg]:size-4",
              active && "text-sidebar-active-foreground",
            )}
            style={iconColor && !active ? { color: iconColor } : undefined}
          >
            {icon}
          </span>
        ) : null}
        <span className="fds-sidebar-label min-w-0 flex-1 truncate">{children}</span>
        {badge ? (
          // 折叠态没有横向位置，内联计数会压在图标上，故隐藏
          <span
            className={cn(
              "fds-sidebar-label shrink-0 font-mono text-2xs text-sidebar-muted",
              collapsed && "hidden",
            )}
          >
            {badge}
          </span>
        ) : null}
        {unread ? (
          <span
            aria-label="有未读内容"
            className={cn(
              "fds-sidebar-unread size-1.5 shrink-0 rounded-full bg-sidebar-unread",
              collapsed && "absolute right-1.5 top-1.5",
            )}
          />
        ) : null}
      </a>
    );
  },
);
SidebarItem.displayName = "SidebarItem";

/* ---------- Footer ---------- */

export const SidebarFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("shrink-0 border-t border-sidebar-border p-2", className)}
    {...props}
  />
));
SidebarFooter.displayName = "SidebarFooter";

export const SidebarSeparator = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    role="separator"
    // 两端与导航项内容（图标左缘、计数右缘）对齐
    className={cn("mx-2.5 my-1.5 h-px bg-sidebar-border", className)}
    {...props}
  />
));
SidebarSeparator.displayName = "SidebarSeparator";