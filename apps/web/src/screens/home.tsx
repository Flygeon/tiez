import { useState } from "react";
import {
  Banner,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  InfiniteScroll,
  ListCard,
  Segmented,
  SegmentedItem,
} from "@flygeon/design-system";
import { ArrowUpDown, Inbox, Rss } from "lucide-react";
import { useLocation } from "preact-iso";
import { useSession } from "@/features/auth/session";
import { usePublicConfig } from "@/features/search/queries";
import { useHotThreads, useThreads, flattenThreads } from "@/features/threads/queries";
import type { ThreadFilter, ThreadSort } from "@/lib/types";
import { HomeRail } from "./home-rail";
import { TopicListSkeleton, TopicRow, TopicRowHeader } from "./topic-row";

/** 筛选条换 filter、排序换 sort，两者都进 queryKey；密度只影响行内显隐，不触发请求 */

const SORT_LABELS: Record<ThreadSort, string> = {
  recent: "最新回复",
  newest: "最新发布",
  most_replied: "最多回复",
};

/** 「热门」走单独的接口（近 48 小时热度，不分页），不是列表筛选参数 */
type HomeFilter = ThreadFilter | "hot";

const FILTERS: Array<{ value: HomeFilter; label: string }> = [
  { value: "all", label: "最新" },
  { value: "hot", label: "热门" },
  { value: "featured", label: "本周精华" },
  { value: "solved", label: "已解决" },
];

/** 「关注」只对登录者有意义，未登录不出现这一项 */
const FOLLOWING_FILTER: { value: HomeFilter; label: string } = {
  value: "following",
  label: "关注",
};

export function HomeScreen() {
  const { route } = useLocation();
  const [sort, setSort] = useState<ThreadSort>("recent");
  const [filter, setFilter] = useState<HomeFilter>("all");
  const { user } = useSession();
  // 退出登录后不能还停在「关注」上：接口会 401，退回「最新」
  const activeFilter: HomeFilter = filter === "following" && !user ? "all" : filter;
  const filters = user ? [...FILTERS, FOLLOWING_FILTER] : FILTERS;
  const isHot = activeFilter === "hot";

  const listQuery = useThreads({
    sort,
    filter: isHot ? "all" : activeFilter,
    enabled: !isHot,
  });
  const hotQuery = useHotThreads(isHot);
  const paged = flattenThreads(listQuery.data?.pages);
  const threads = isHot ? (hotQuery.data?.threads ?? []) : paged.threads;
  const hasMore = isHot ? false : paged.hasMore;
  const query = isHot ? hotQuery : listQuery;
  // 右栏开关是站点级设置；配置未到手时一律不渲染，避免骨架屏闪一下又消失
  const railVisible = usePublicConfig().data?.railVisible === true;

  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:flex-row md:gap-8 md:px-6">
      {/* 主列 min-w-0 让长标题在窄屏收缩；右栏只在 md 以上出现，否则会落到无限列表底下 */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">全部主题</h1>
          <div className="ml-auto flex items-center gap-2">
            {/* 订阅链接必须带 target：preact-iso 会拦截无 target 的同源 <a> 当站内路由，/feed.atom 会被判 404 */}
            <Button asChild variant="outline" size="sm">
              <a href="/feed.atom" target="_blank" rel="noopener noreferrer">
                <Rss />
                订阅
              </a>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm">
                  <ArrowUpDown />
                  {SORT_LABELS[sort]}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {(Object.keys(SORT_LABELS) as ThreadSort[]).map((value) => (
                  <DropdownMenuItem key={value} onSelect={() => setSort(value)}>
                    {SORT_LABELS[value]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <Segmented
          value={activeFilter}
          onValueChange={(value) => setFilter(value as HomeFilter)}
          className="mt-6"
        >
          {filters.map((item) => (
            <SegmentedItem key={item.value} value={item.value}>
              {item.label}
            </SegmentedItem>
          ))}
        </Segmented>

        <div className="mt-4">
          {query.isPending ? <TopicListSkeleton /> : null}

          {query.isError ? (
            <Banner
              variant="destructive"
              title="没能加载主题列表"
              action={
                <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                  重试
                </Button>
              }
            >
              {query.error instanceof Error ? query.error.message : "请稍后再试"}
            </Banner>
          ) : null}

          {query.isSuccess && threads.length === 0 ? (
            <EmptyState
              icon={<Inbox />}
              title="这个筛选下还没有主题"
              action={
                <Button variant="primary" size="sm" onClick={() => route("/new")}>
                  发第一帖
                </Button>
              }
            />
          ) : null}

          {threads.length > 0 ? (
            <>
              <TopicRowHeader />
              <ListCard className="fds-stagger">
                {threads.map((thread) => (
                  <TopicRow key={thread.id} thread={thread} />
                ))}
              </ListCard>
              {/* InfiniteScroll 只当哨兵；把列表放进 children 会被收缩居中，行只剩一半宽 */}
              <InfiniteScroll
                loading={listQuery.isFetchingNextPage}
                done={!hasMore}
                onLoadMore={() => {
                  // 已经在取下一页时不重复触发：IntersectionObserver 在滚动期间会连发多次。
                  if (hasMore && !listQuery.isFetchingNextPage) void listQuery.fetchNextPage();
                }}
              >
                没有更多主题了
              </InfiniteScroll>
            </>
          ) : null}
        </div>
      </div>

      {railVisible ? (
        <aside className="hidden w-64 shrink-0 md:block">
          <HomeRail />
        </aside>
      ) : null}
    </div>
  );
}
