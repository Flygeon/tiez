import { useState } from "react";
import {
  Banner,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  InfiniteScroll,
  ListCard,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@flygeon/design-system";
import { ArrowUpDown, Inbox } from "lucide-react";
import { flattenThreads, useBoard, useThreads } from "@/features/threads/queries";
import type { ThreadFilter, ThreadSort } from "@/lib/types";
import { TopicRow } from "./topic-row";

/**
 * 板块页：与首页同一份列表，但锁定在一个板块内，并且多一条面包屑。
 *
 * 抽出来而不是复用 HomeScreen 的理由：板块页没有 Banner、没有密度切换，
 * 顶部的上下文（面包屑 + 板块简介）是首页没有的。
 * 强行用 props 分支会让两个屏幕互相牵着走，改一边就动到另一边。
 */

const SORT_LABELS: Record<ThreadSort, string> = {
  recent: "最新回复",
  newest: "最新发布",
  most_replied: "最多回复",
};

const FILTERS: Array<{ value: ThreadFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "featured", label: "精华" },
  { value: "solved", label: "已解决" },
];

export interface BoardScreenProps {
  params?: { slug?: string };
  slug?: string;
}

export function BoardScreen({ params, slug }: BoardScreenProps) {
  const boardSlug = slug ?? params?.slug;
  const [sort, setSort] = useState<ThreadSort>("recent");
  const [filter, setFilter] = useState<ThreadFilter>("all");

  const boardQuery = useBoard(boardSlug);
  /**
   * 列表只在板块校验通过后才发：
   * - slug 还没解析出来时，useThreads 会把 undefined 当成「全部板块」，先闪一下全站主题；
   * - slug 不存在时，同时渲染「板块不存在」和「这个板块还没有主题」是两个矛盾的事实。
   * 所以这里等 boardQuery 成功，而不是只管 slug 有没有值。
   */
  const listQuery = useThreads({
    board: boardSlug,
    sort,
    filter,
    enabled: boardQuery.isSuccess,
  });
  const { threads, hasMore } = flattenThreads(listQuery.data?.pages);

  return (
    <div className="px-4 md:px-6 py-6">
      <Breadcrumb className="mb-4">
        <BreadcrumbList className="text-2xs text-subtle-foreground">
          <BreadcrumbItem>
            <BreadcrumbLink href="/">全部主题</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage className="font-mono text-muted-foreground">
              {boardQuery.data?.name ?? boardSlug}
            </BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          {boardQuery.data?.name ?? "板块"}
        </h1>
        <span className="font-mono text-2xs tabular-nums text-subtle-foreground">
          {boardQuery.data ? `${boardQuery.data.threadCount} 个主题` : null}
        </span>
        <div className="ml-auto">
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

      {boardQuery.data?.summary ? (
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          {boardQuery.data.summary}
        </p>
      ) : null}

      <Tabs
        value={filter}
        onValueChange={(value) => setFilter(value as ThreadFilter)}
        className="mt-4"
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
        {boardQuery.isError ? (
          <Banner variant="destructive" title="这个板块不存在">
            {boardQuery.error instanceof Error ? boardQuery.error.message : "请检查地址"}
          </Banner>
        ) : null}

        {listQuery.isPending && boardSlug ? (
          <div className="space-y-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : null}

        {listQuery.isError ? (
          <Banner variant="destructive" title="没能加载主题列表">
            {listQuery.error instanceof Error ? listQuery.error.message : "请稍后再试"}
          </Banner>
        ) : null}

        {listQuery.isSuccess && threads.length === 0 ? (
          <EmptyState
            icon={<Inbox />}
            title="这个板块还没有主题"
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
                <TopicRow key={thread.id} thread={thread} />
              ))}
            </ListCard>
            {/* 同首页：InfiniteScroll 只当哨兵，不作为列表容器。 */}
            <InfiniteScroll
              loading={listQuery.isFetchingNextPage}
              done={!hasMore}
              onLoadMore={() => {
                if (hasMore && !listQuery.isFetchingNextPage) void listQuery.fetchNextPage();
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
