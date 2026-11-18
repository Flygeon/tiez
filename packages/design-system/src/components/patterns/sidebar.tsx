import * as React from "react";
import { ChevronDown, PanelLeftClose, PanelLeft } from "lucide-react";
import { cn } from "../../lib/utils";

/**
 * Sidebar — collapsible application-shell navigation pattern.
 *
 * Composed entirely from FDS tokens: surfaces, active tint, unread dot,
 * group borders and the rail width all resolve through --sidebar-*. A brand
 * re-theme therefore changes the shell without touching this file.
 *
 * The component is deliberately presentational: collapse state, active item
 * and group expansion are all controlled props, so it fits any router.
 */

/* ---------- Context ---------- */

interface SidebarContextValue {
  collapsed: boolean;
  /**
   * Registers which item is currently active so the root can draw a single
   * floating highlight that slides between items instead of each item
   * hard-cutting its own background.
   */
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

    // Places the floating highlight over whichever item is active. Runs
    // imperatively on purpose: position depends on layout (scroll, resize,
    // collapse), none of which should re-render the tree.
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

    // Keep the highlight glued to the item while the shell resizes, the page
    // scrolls or an inner region scrolls (capture catches nested scrollers).
    React.useEffect(() => {
      placeIndicator();
      const aside = asideRef.current;
      if (!aside) return;
      const observer =
        typeof ResizeObserver === "undefined" ? null : new ResizeObserver(placeIndicator);
      observer?.observe(aside);
      window.addEventListener("resize", placeIndicator);
      aside.addEventListener("scroll", placeIndicator, true);
      // Entrance and per-item animations move boxes after we measure (the
      // stagger offsets items by -10px), so re-measure whenever one ends.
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

    // Suppress the slide on first paint so the highlight appears in place
    // rather than flying in from the top-left corner.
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
            // 宽度（桌面折叠）、位移（窄屏抽屉）共用一个过渡。注意 Tailwind v4
            // 的 translate-x-* 写的是独立属性 `translate`，不是 `transform`：
            // 过渡列表里写 transform 收不到任何东西，抽屉会「啪」地出现。
            // visibility 也列进来，让收起时那层 invisible 延到过渡结束再生效，
            // 否则元素滑到一半就被隐藏，看上去仍然没有动画。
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
    className={cn("relative flex h-14 shrink-0 items-center gap-2 px-3", className)}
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
        "inline-flex size-8 shrink-0 items-center justify-center rounded-md",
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
        "fds-sidebar-brand flex min-w-0 items-center gap-2",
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

  // The rail has no room for a disclosure control, so the label becomes a
  // spacer. Deliberately no hairline here: separators between groups are the
  // author's choice via <SidebarSeparator>, and drawing a rule from both would
  // stack two hairlines a few pixels apart.
  if (collapsed) {
    return <div className="fds-sidebar-rule my-1.5 h-px" aria-hidden />;
  }

  return (
    <div className="fds-sidebar-group-label group/label flex items-center gap-1 px-2 py-1">
      <button
        ref={ref}
        type="button"
        disabled={!collapsible}
        aria-expanded={collapsible ? open : undefined}
        onClick={() => collapsible && onOpenChange?.(!open)}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1.5 text-left",
          "font-mono text-2xs font-medium uppercase tracking-wider",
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
      // Folding a group is a wide-sidebar affordance: the rail has no room for
      // a disclosure control, so it always shows every item. Otherwise a group
      // collapsed while expanded would leave its label rule behind with
      // nothing under it.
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
  /**
   * Optional data-driven icon color (e.g. a category color from the host app).
   * Defaults to the current text color; pass a CSS color to tint the icon only.
   */
  iconColor?: string;
}

export const SidebarItem = React.forwardRef<HTMLAnchorElement, SidebarItemProps>(
  ({ icon, active = false, badge, unread = false, iconColor, children, className, ...props }, ref) => {
    const { collapsed, setActiveItem } = useSidebar();
    const localRef = React.useRef<HTMLAnchorElement | null>(null);
    const token = React.useRef(Symbol("sidebar-item")).current;

    // Hand this item to the root so the single shared highlight can slide to
    // it; release it only if this item is the one currently registered.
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
          // `press` owns the transition list here (transform + colors + bg);
          // a sibling transition-colors would override its transform.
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
          // Hidden in rail mode: there is no horizontal room beside the icon,
          // so an inline count would sit on top of it.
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
    className={cn("mx-2 my-1.5 h-px bg-sidebar-border", className)}
    {...props}
  />
));
SidebarSeparator.displayName = "SidebarSeparator";