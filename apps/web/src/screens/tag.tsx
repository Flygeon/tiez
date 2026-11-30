import { useState } from "react";
import {
  Banner,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  InfiniteScroll,
  ListCard,
  Segmented,
  SegmentedItem,
  Button,
} from "@flygeon/design-system";
import { ArrowUpDown, Inbox } from "lucide-react";
import { flattenThreads, useTagInfo, useThreads } from "@/features/threads/queries";
import type { ThreadFilter, ThreadSort } from "@/lib/types";
import { TopicListSkeleton, TopicRow, TopicRowHeader } from "./topic-row";
import { TopicFollowButton } from "./topic-follow-button";

/** 标签页与板块页同一份列表，保留排序与筛选，但不给简介与订阅：标签没有维护者，也没有订阅语义 */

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

export interface TagScreenProps {
  params?: { slug?: string };
  slug?: string;
}

export function TagScreen({ params, slug }: TagScreenProps) {
  const tagSlug = slug ?? params?.slug;
  const [sort, setSort] = useState<ThreadSort>("recent");
  const [filter, setFilter] = useState<ThreadFilter>("all");

  const tagQuery = useTagInfo(tagSlug);
  /** 列表等标签校验通过再发：未解析会先闪全站，不存在则会同时显示两种矛盾状态 */
  const listQuery = useThreads({
    tag: tagSlug,
    sort,
    filter,
    enabled: tagQuery.isSuccess,
  });
  const { threads, hasMore } = flattenThreads(listQuery.data?.pages);

  return (
    <div className="px-4 py-6 md:px-6">
      <Breadcrumb className="mb-4">
        <BreadcrumbList className="text-2xs text-subtle-foreground">
          <BreadcrumbItem>
            <BreadcrumbLink href="/">全部主题</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage className="font-mono text-muted-foreground">
              #{tagQuery.data?.name ?? tagSlug}
            </BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          #{tagQuery.data?.name ?? "标签"}
        </h1>
        <span className="font-mono text-2xs tabular-nums text-subtle-foreground">
          {tagQuery.data ? `${tagQuery.data.threadCount} 个主题` : null}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {tagSlug && tagQuery.isSuccess ? <TopicFollowButton kind="tags" slug={tagSlug} /> : null}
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
        {tagQuery.isError ? (
          <Banner variant="destructive" title="这个标签不存在">
            {tagQuery.error instanceof Error ? tagQuery.error.message : "请检查地址"}
          </Banner>
        ) : null}

        {listQuery.isPending && tagSlug && tagQuery.isSuccess ? <TopicListSkeleton /> : null}

        {listQuery.isError ? (
          <Banner variant="destructive" title="没能加载主题列表">
            {listQuery.error instanceof Error ? listQuery.error.message : "请稍后再试"}
          </Banner>
        ) : null}

        {listQuery.isSuccess && threads.length === 0 ? (
          <EmptyState
            icon={<Inbox />}
            title="这个标签下还没有主题"
            action={
              <Button variant="primary" size="sm" asChild>
                <a href="/">去全部主题看看</a>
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
