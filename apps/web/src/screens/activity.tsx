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
} from "@flygeon/design-system";
import { Activity, Award } from "lucide-react";
import { useLocation } from "preact-iso";
import { useSession } from "@/features/auth/session";
import { useActivity } from "@/features/community/queries";
import type { ActivityItem } from "@/lib/types";
import { ProfileLink } from "./profile-link";

const TYPE_LABELS: Record<ActivityItem["type"], string> = {
  thread: "发布了主题",
  reply: "回复了",
  achievement: "解锁成就",
};

function ActivityRow({ item }: { item: ActivityItem }) {
  const href = item.thread
    ? item.type === "reply"
      ? `/t/${item.thread.number}#floor-${item.floor}`
      : `/t/${item.thread.number}`
    : `/u/${item.actor.handle}`;
  return (
    <div className="fds-row-accent relative flex gap-3 px-4 py-3 transition-colors hover:bg-card-hover">
      <a href={href} aria-label={item.thread?.title ?? item.achievement?.title} className="absolute inset-0" />
      <ProfileLink handle={item.actor.handle} label={item.actor.displayName} className="relative mt-0.5 shrink-0">
        <Avatar name={item.actor.displayName} src={item.actor.avatarUrl ?? undefined} size="sm" tone="neutral" />
      </ProfileLink>
      <div className="pointer-events-none min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
          <span className="font-medium text-foreground">{item.actor.displayName}</span>
          <span className="text-muted-foreground">{TYPE_LABELS[item.type]}</span>
          {item.thread ? <span className="min-w-0 truncate font-medium text-foreground">{item.thread.title}</span> : null}
          {item.achievement ? (
            <Badge variant="primary" size="sm">
              <Award className="size-3" />
              {item.achievement.title}
            </Badge>
          ) : null}
        </div>
        {item.excerpt ? <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{item.excerpt}</p> : null}
        <RelativeTime value={item.createdAt} locale="zh-CN" className="mt-1 block text-2xs text-subtle-foreground" />
      </div>
    </div>
  );
}

/** 关注动态：关注的人发的主题、回复与解锁的成就，按时间混排 */
export function ActivityScreen() {
  const { user, isPending } = useSession();
  const { route } = useLocation();
  const query = useActivity(Boolean(user));

  if (isPending || (user && query.isPending)) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-4 h-64 w-full" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Banner
          variant="info"
          title="登录后查看关注的人的动态"
          action={
            <Button variant="primary" size="sm" onClick={() => route("/login")}>
              去登录
            </Button>
          }
        />
      </div>
    );
  }

  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const hasMore = query.hasNextPage;

  return (
    <div className="px-4 md:px-6 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">动态</h1>
      {query.isError ? <Banner variant="destructive" title="没能加载动态" className="mt-4" /> : null}
      {items.length === 0 && !query.isError ? (
        <EmptyState className="mt-4" icon={<Activity />} title="关注的人还没有动态" />
      ) : (
        <>
          <ListCard className="fds-stagger mt-4">
            {items.map((item) => (
              <ActivityRow key={`${item.type}:${item.id}`} item={item} />
            ))}
          </ListCard>
          <InfiniteScroll
            loading={query.isFetchingNextPage}
            done={!hasMore}
            onLoadMore={() => {
              if (hasMore && !query.isFetchingNextPage) void query.fetchNextPage();
            }}
          />
        </>
      )}
    </div>
  );
}
