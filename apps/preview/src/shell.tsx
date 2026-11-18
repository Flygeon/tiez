import {
  Avatar,
  Badge,
  Button,
  Input,
  Segmented,
  SegmentedItem,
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
  Bookmark,
  CircleDot,
  Compass,
  Flame,
  Hash,
  Inbox,
  LayoutGrid,
  PenLine,
  Search,
  Settings,
  Sparkles,
  Tag,
  Users,
} from "lucide-react";
import { useState, type ReactNode } from "react";

export type ScreenKey = "home" | "topic" | "compose" | "capabilities";

const NAV_PRIMARY: { key: string; label: string; icon: ReactNode; badge?: string; unread?: boolean }[] = [
  { key: "all", label: "全部主题", icon: <LayoutGrid />, badge: "4 821" },
  { key: "hot", label: "正在发生", icon: <Flame />, unread: true },
  { key: "featured", label: "精华", icon: <Sparkles />, badge: "37" },
  { key: "unread", label: "未读", icon: <CircleDot />, badge: "12", unread: true },
  { key: "bookmarks", label: "我的收藏", icon: <Bookmark /> },
  { key: "inbox", label: "消息", icon: <Inbox />, badge: "3", unread: true },
];

const NAV_CATEGORIES: { key: string; label: string; count: string }[] = [
  { key: "eng", label: "工程实践", count: "318" },
  { key: "db", label: "数据库", count: "204" },
  { key: "ds", label: "设计系统", count: "176" },
  { key: "tools", label: "工具链", count: "142" },
  { key: "team", label: "团队", count: "96" },
  { key: "arch", label: "架构", count: "88" },
];

export interface ShellProps {
  screen: ScreenKey;
  activeNav?: string;
  children: ReactNode;
  rail?: ReactNode;
}

export function Shell({ screen, activeNav = "all", children, rail }: ShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [density, setDensity] = useState("comfortable");

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden bg-background text-foreground">
      <Sidebar collapsed={collapsed} className="shrink-0">
        <SidebarHeader>
          <SidebarBrand>
            <span className="grid size-6 shrink-0 place-items-center rounded-xs bg-primary font-mono text-2xs font-bold text-primary-foreground">
              T
            </span>
            <span className="fds-sidebar-label min-w-0 truncate text-sm font-semibold tracking-tight">
              Tiez
            </span>
          </SidebarBrand>
          <span className="ml-auto">
            <SidebarToggle collapsed={collapsed} onClick={() => setCollapsed(!collapsed)} />
          </span>
        </SidebarHeader>

        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>浏览</SidebarGroupLabel>
            <SidebarGroupContent>
              {NAV_PRIMARY.map((item) => (
                <SidebarItem
                  key={item.key}
                  href="#home"
                  icon={item.icon}
                  active={activeNav === item.key}
                  badge={item.badge}
                  unread={item.unread}
                >
                  {item.label}
                </SidebarItem>
              ))}
            </SidebarGroupContent>
          </SidebarGroup>

          <SidebarSeparator />

          <SidebarGroup>
            <SidebarGroupLabel>分类</SidebarGroupLabel>
            <SidebarGroupContent>
              {NAV_CATEGORIES.map((item) => (
                <SidebarItem
                  key={item.key}
                  href="#home"
                  icon={<Hash />}
                  active={activeNav === item.key}
                  badge={item.count}
                >
                  {item.label}
                </SidebarItem>
              ))}
            </SidebarGroupContent>
          </SidebarGroup>

          <SidebarSeparator />

          <SidebarGroup>
            <SidebarGroupLabel>发现</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarItem href="#capabilities" icon={<Compass />} active={screen === "capabilities"}>
                能力清单
              </SidebarItem>
              <SidebarItem href="#home" icon={<Tag />}>
                标签
              </SidebarItem>
              <SidebarItem href="#home" icon={<Users />}>
                成员
              </SidebarItem>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter>
          <SidebarSeparator />
          <div className="flex items-center gap-2 px-1.5 py-2">
            <Avatar name="林知远" size="md" tone="primary" />
            <span className="fds-sidebar-label min-w-0 flex-1">
              <span className="block truncate text-xs font-medium text-sidebar-foreground">林知远</span>
              <span className="block truncate font-mono text-2xs text-sidebar-muted">维护者 · 12.4k</span>
            </span>
            <span className="fds-sidebar-label">
              <SidebarItem href="#home" icon={<Settings />} className="size-7 justify-center px-0" />
            </span>
          </div>
        </SidebarFooter>
      </Sidebar>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-background px-6">
          <div className="relative min-w-0 max-w-prose flex-1">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle-foreground"
            />
            <Input
              aria-label="搜索主题"
              placeholder="搜索主题、标签或成员"
              className="pl-9 pr-16"
              defaultValue=""
            />
            <span className="pointer-events-none absolute right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-xs border border-border bg-surface-muted px-1 py-0.5 font-mono text-2xs text-subtle-foreground">
              ⌘K
            </span>
          </div>

          <span className="hidden shrink-0 items-center md:flex">
            <Segmented value={density} onValueChange={setDensity} aria-label="列表密度">
              <SegmentedItem value="comfortable">舒适</SegmentedItem>
              <SegmentedItem value="compact">紧凑</SegmentedItem>
            </Segmented>
          </span>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="通知">
                <span className="relative">
                  <Bell />
                  <span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-primary" />
                </span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>通知 · 3 条未读</TooltipContent>
          </Tooltip>

          <Button variant="primary" size="sm">
            <PenLine />
            发新帖
          </Button>
        </header>

        <div className="flex min-h-0 flex-1">
          <main className="min-w-0 flex-1 overflow-hidden">
            {children}
          </main>
          {rail ? (
            <aside className="hidden w-80 shrink-0 overflow-hidden border-l border-border bg-surface xl:block">
              {rail}
            </aside>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function RailSection({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="border-b border-border px-5 py-4">
      <h2 className="mb-3 font-mono text-2xs font-medium uppercase tracking-widest text-subtle-foreground">
        {label}
      </h2>
      {children}
    </section>
  );
}

export function StatGrid({ items }: { items: { label: string; value: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-3">
      {items.map((item) => (
        <div key={item.label}>
          <div className="font-mono text-lg font-medium tracking-tight text-foreground">{item.value}</div>
          <div className="text-2xs text-subtle-foreground">{item.label}</div>
        </div>
      ))}
    </div>
  );
}

export function CategoryPill({ children }: { children: ReactNode }) {
  return <Badge variant="outline">{children}</Badge>;
}

export { Separator };
