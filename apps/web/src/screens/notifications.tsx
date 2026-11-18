import { useState } from "react";
import {
  Avatar,
  Badge,
  Banner,
  Button,
  EmptyState,
  InfiniteScroll,
  ListCard,
  RelativeTime,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { ApiError } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import {
  flattenNotifications,
  useMarkAllRead,
  useMarkRead,
  useNotifications,
} from "@/features/search/queries";
import type { NotificationItem, NotifyKind } from "@/lib/types";

/**
 * 通知收件箱。
 *
 * 通知不存文案（见服务端 comment），所以这里负责把「kind + actor + thread + floor」
 * 拼成人话。拼在前端的另一个好处：同一件事可以按视角变措辞，
 * 而收件人视角就是这一屏唯一的视角。
 */

const KIND_LABEL: Record<NotifyKind, string> = {
  reply: "回复了你",
  mention: "在回复中提到了你",
  thread_post: "回复的主题有新动态",
  badge: "获得了新徽章",
  moderation: "收到一条治理通知",
};

/** 只有 reply / mention 会带具体楼层；thread_post 是「整条主题」级别的事件。 */
function describe(item: NotificationItem): string {
  const who = item.actor?.displayName ?? "有人";
  return `${who} ${KIND_LABEL[item.kind]}`;
}

function NotificationRow({
  item,
  onRead,
}: {
  item: NotificationItem;
  onRead: (id: string) => void;
}) {
  const href = item.thread
    ? item.post
      ? `/t/${item.thread.id}#floor-${item.post.floor}`
      : `/t/${item.thread.id}`
    : "/notifications";

  return (
    <div
      className={
        // 未读用左侧的强调条标出来，而不是整行加背景：
        // 整行变色会让「已读」看起来像禁用状态。
        item.isRead
          ? "flex items-start gap-3 px-4 py-3"
          : "flex items-start gap-3 border-l-2 border-primary bg-primary-subtle px-4 py-3"
      }
    >
      <Avatar
        name={item.actor?.displayName ?? "系统"}
        src={item.actor?.avatarUrl ?? undefined}
        size="sm"
        tone={item.isRead ? "neutral" : "primary"}
        className="mt-0.5 shrink-0"
      />

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <a href={href} className="text-sm font-medium hover:underline">
            {describe(item)}
          </a>
          {item.post ? (
            <span className="font-mono text-2xs text-subtle-foreground">
              第 {item.post.floor} 楼
            </span>
          ) : null}
          <RelativeTime
            value={item.createdAt}
            locale="zh-CN"
            className="font-mono text-2xs text-subtle-foreground"
          />
          {item.isRead ? null : (
            <Badge variant="primary" size="sm">
              未读
            </Badge>
          )}
        </div>

        {item.thread ? (
          <a
            href={href}
            className="mt-0.5 block truncate text-xs text-muted-foreground hover:text-foreground"
          >
            {item.thread.title}
          </a>
        ) : null}
      </div>

      {item.isRead ? null : (
        <Button variant="ghost" size="xs" onClick={() => onRead(item.id)}>
          标为已读
        </Button>
      )}
    </div>
  );
}

export function NotificationsScreen() {
  const { user, isPending } = useSession();
  const { route } = useLocation();
  const [filter, setFilter] = useState<"all" | "unread">("all");

  // 未登录时不发请求：收件箱是「我的」，没有身份就没有内容可问。
  const query = useNotifications(filter, Boolean(user));
  const { items, hasMore, unread } = flattenNotifications(query.data?.pages);
  const markRead = useMarkRead();
  const markAllRead = useMarkAllRead();

  if (isPending) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-4 h-16 w-full" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Banner
          variant="info"
          title="通知需要先登录"
          action={
            <Button variant="primary" size="sm" onClick={() => route("/login")}>
              去登录
            </Button>
          }
        >
          登录后这里会显示谁回复了你、谁提到了你
        </Banner>
      </div>
    );
  }

  return (
    <div className="px-4 md:px-6 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">通知</h1>
        {unread > 0 ? (
          <span className="font-mono text-2xs tabular-nums text-subtle-foreground">
            {unread} 条未读
          </span>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={markAllRead.isPending || unread === 0}
          onClick={() => markAllRead.mutate()}
        >
          全部标为已读
        </Button>
      </div>

      <Tabs
        value={filter}
        onValueChange={(value) => setFilter(value as "all" | "unread")}
        className="mt-4"
      >
        <TabsList>
          <TabsTrigger value="all">全部</TabsTrigger>
          <TabsTrigger value="unread">未读</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="mt-4">
        {query.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : null}

        {query.isError ? (
          <Banner variant="destructive" title="没能加载通知">
            {query.error instanceof ApiError ? query.error.message : "请稍后再试"}
          </Banner>
        ) : null}

        {query.isSuccess && items.length === 0 ? (
          <EmptyState
            title={filter === "unread" ? "没有未读通知" : "还没有通知"}
          />
        ) : null}

        {items.length > 0 ? (
          <>
            <ListCard>
              {items.map((item) => (
                <NotificationRow
                  key={item.id}
                  item={item}
                  onRead={(id) => markRead.mutate([id])}
                />
              ))}
            </ListCard>
            <InfiniteScroll
              loading={query.isFetchingNextPage}
              done={!hasMore}
              onLoadMore={() => {
                if (hasMore && !query.isFetchingNextPage) void query.fetchNextPage();
              }}
            >
              没有更多通知了
            </InfiniteScroll>
          </>
        ) : null}
      </div>
    </div>
  );
}
