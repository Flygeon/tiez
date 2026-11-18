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
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@flygeon/design-system";
import { ArrowUpDown, Inbox } from "lucide-react";
import { useThreads, flattenThreads } from "@/features/threads/queries";
import type { ThreadFilter, ThreadSort } from "@/lib/types";
import { TopicRow } from "./topic-row";

/**
 * 首页：主题列表。
 *
 * Tabs 与排序是两个独立的维度 —— Tabs 换的是 filter（精华/待解决），
 * 排序换的是 sort。两者都写进 queryKey，所以切哪个都会重新取数。
 * 密度只影响行内显隐，不触发请求。
 */

const SORT_LABELS: Record<ThreadSort, string> = {
  recent: "最新回复",
  newest: "最新发布",
  most_replied: "最多回复",
};

const FILTERS: Array<{ value: ThreadFilter; label: string }> = [
  { value: "all", label: "最新" },
  { value: "featured", label: "本周精华" },
  { value: "solved", label: "已解决" },
];

export function HomeScreen() {
  const [sort, setSort] = useState<ThreadSort>("recent");
  const [filter, setFilter] = useState<ThreadFilter>("all");
  const [density, setDensity] = useState("comfortable");

  const query = useThreads({ sort, filter });
  const { threads, hasMore } = flattenThreads(query.data?.pages);

  return (
    <div className="px-4 md:px-6 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">全部主题</h1>
        <div className="ml-auto flex items-center gap-2">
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
          <Segmented value={density} onValueChange={setDensity}>
            <SegmentedItem value="comfortable">舒适</SegmentedItem>
            <SegmentedItem value="compact">紧凑</SegmentedItem>
          </Segmented>
        </div>
      </div>

      <Banner variant="info" title="本周话题" className="mt-4">
        你最近删掉的一行代码是什么
      </Banner>

      <Tabs
        value={filter}
        onValueChange={(value) => setFilter(value as ThreadFilter)}
        className="mt-6"
      >
        <TabsList>
          {FILTERS.map((item) => (
            <TabsTrigger key={item.value} value={item.value}>
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className="mt-4">
        {query.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : null}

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
              <Button variant="primary" size="sm">
                发第一帖
              </Button>
            }
          />
        ) : null}

        {threads.length > 0 ? (
          <>
            <ListCard>
              {threads.map((thread) => (
                <TopicRow
                  key={thread.id}
                  thread={thread}
                  compact={density === "compact"}
                />
              ))}
            </ListCard>
            {/*
              列表放外面，InfiniteScroll 只当哨兵用。
              它的根节点是 flex items-center justify-center，把列表塞进 children
              会让整列被收缩到内容宽度再居中 —— 表现就是行只有一半宽、左边空一大块。
            */}
            <InfiniteScroll
              loading={query.isFetchingNextPage}
              done={!hasMore}
              onLoadMore={() => {
                // 已经在取下一页时不重复触发：IntersectionObserver 在滚动期间会连发多次。
                if (hasMore && !query.isFetchingNextPage) void query.fetchNextPage();
              }}
            >
              没有更多主题了
            </InfiniteScroll>
          </>
        ) : null}
      </div>
    </div>
  );
}
