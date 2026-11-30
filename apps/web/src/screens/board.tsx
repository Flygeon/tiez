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
  Segmented,
  SegmentedItem,
} from "@flygeon/design-system";
import { ArrowUpDown, Inbox, Rss } from "lucide-react";
import { useLocation } from "preact-iso";
import { flattenThreads, useBoard, useThreads } from "@/features/threads/queries";
import type { ThreadFilter, ThreadSort } from "@/lib/types";
import { TopicListSkeleton, TopicRow, TopicRowHeader } from "./topic-row";
import { TopicFollowButton } from "./topic-follow-button";

/** 板块页是锁在一个板块内的主题列表，顶部多面包屑与简介；不复用首页，避免两屏用 props 互相牵制 */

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
  const { route } = useLocation();
  const boardSlug = slug ?? params?.slug;
  const [sort, setSort] = useState<ThreadSort>("recent");
  const [filter, setFilter] = useState<ThreadFilter>("all");

  const boardQuery = useBoard(boardSlug);
  /** 列表只在板块校验通过后才发：slug 未解析会被当成全部板块先闪全站，slug 不存在则会同时显示两种矛盾状态 */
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
        <div className="ml-auto flex items-center gap-2">
          {boardSlug ? <TopicFollowButton kind="boards" slug={boardSlug} /> : null}
          {boardSlug ? (
            <Button asChild variant="outline" size="sm">
              {/* target 见首页同处注释：不带它会被 preact-iso 当成站内路由。 */}
              <a
                href={"/b/" + boardSlug + "/feed.atom"}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Rss />
                订阅
              </a>
            </Button>
          ) : null}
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

      <Segmented
        value={filter}
        onValueChange={(value) => setFilter(value as ThreadFilter)}
        className="mt-4"
      >
        {FILTERS.map((item) => (
          <SegmentedItem key={item.value} value={item.value}>
            {item.label}
          </SegmentedItem>
        ))}
      </Segmented>

      <div className="mt-4">
        {boardQuery.isError ? (
          <Banner variant="destructive" title="这个板块不存在">
            {boardQuery.error instanceof Error ? boardQuery.error.message : "请检查地址"}
          </Banner>
        ) : null}

        {listQuery.isPending && boardSlug ? <TopicListSkeleton /> : null}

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
              <Button
                variant="primary"
                size="sm"
                onClick={() => route(boardSlug ? `/new?board=${boardSlug}` : "/new")}
              >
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
