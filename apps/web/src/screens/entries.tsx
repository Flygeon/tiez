import {
  Badge,
  Banner,
  Button,
  EmptyState,
  InfiniteScroll,
  ListCard,
  RelativeTime,
  Skeleton,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { FileText } from "lucide-react";
import { ApiError } from "@/lib/api";
import { flattenEntries, useEntries } from "@/features/search/queries";
import { useSession } from "@/features/auth/session";

/**
 * 条目列表。
 *
 * 条目和主题是两种东西：主题是按时间追加的对话，条目是可以反复重写的稳定文档。
 * 所以这一屏没有「最新回复」这类排序 —— 按最近更新排就够了，
 * 因为读者关心的是「哪些结论刚被修订过」。
 */

export function EntriesScreen() {
  const { user } = useSession();
  const { route } = useLocation();
  const query = useEntries();
  const { entries, hasMore } = flattenEntries(query.data?.pages);

  const canCreate = Boolean(user) && (user!.capabilities.includes("entry.write") || user!.trustLevel >= 3);

  return (
    <div className="px-4 md:px-6 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">条目</h1>
        {canCreate ? (
          <Button
            variant="primary"
            size="sm"
            className="ml-auto"
            onClick={() => route("/w/new")}
          >
            新建条目
          </Button>
        ) : null}
      </div>

      <div className="mt-4">
        {query.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : null}

        {query.isError ? (
          <Banner variant="destructive" title="没能加载条目列表">
            {query.error instanceof ApiError ? query.error.message : "请稍后再试"}
          </Banner>
        ) : null}

        {query.isSuccess && entries.length === 0 ? (
          <EmptyState
            icon={<FileText />}
            title="还没有已发布的条目"
            action=
            {
              canCreate ? (
                <Button variant="primary" size="sm" onClick={() => route("/w/new")}>
                  写第一条
                </Button>
              ) : undefined
            }
          />
        ) : null}

        {entries.length > 0 ? (
          <>
            <ListCard>
              {entries.map((entry) => (
                <a
                  key={entry.id}
                  href={`/w/${entry.slug}`}
                  className="block px-4 py-3 hover:bg-card-hover"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {entry.status === "draft" ? (
                      <Badge variant="warning" size="sm">
                        草稿
                      </Badge>
                    ) : null}
                    <h2 className="min-w-0 text-sm font-medium leading-snug">{entry.title}</h2>
                    <span className="font-mono text-2xs text-subtle-foreground">
                      v{entry.version}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 font-mono text-2xs text-subtle-foreground">
                    <span>/{entry.slug}</span>
                    <span>@{entry.author.handle}</span>
                    <RelativeTime value={entry.updatedAt} locale="zh-CN" />
                  </div>
                </a>
              ))}
            </ListCard>
            <InfiniteScroll
              loading={query.isFetchingNextPage}
              done={!hasMore}
              onLoadMore={() => {
                if (hasMore && !query.isFetchingNextPage) void query.fetchNextPage();
              }}
            >
              没有更多条目了
            </InfiniteScroll>
          </>
        ) : null}
      </div>
    </div>
  );
}