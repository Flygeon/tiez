import { useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  ListCard,
  RelativeTime,
  Skeleton,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { Bookmark, Eye, MessageSquare } from "lucide-react";
import { apiGet, apiSend } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import type { BookmarksResponse } from "@/lib/types";

export function BookmarksScreen() {
  const { user, isPending } = useSession();
  const { route } = useLocation();
  const queryClient = useQueryClient();

  const query = useQuery<BookmarksResponse>({
    queryKey: ["bookmarks"],
    queryFn: () => apiGet<BookmarksResponse>("/api/bookmarks"),
    enabled: Boolean(user),
  });

  const remove = useMutation<void, unknown, string>({
    mutationFn: (threadId) => apiSend("DELETE", `/api/threads/${threadId}/bookmark`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["bookmarks"] });
    },
  });

  if (isPending || (user && query.isPending)) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-4 h-40 w-full" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Banner
          variant="info"
          title="收藏夹需要先登录"
          action={
            <Button variant="primary" size="sm" onClick={() => route("/login")}>
              去登录
            </Button>
          }
        />
      </div>
    );
  }

  const items = query.data?.bookmarks ?? [];

  return (
    <div className="px-4 md:px-6 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">我的收藏</h1>

      {items.length === 0 ? (
        <EmptyState
          className="mt-4"
          icon={<Bookmark />}
          title="还没有收藏任何主题"
          action={
            <Button variant="outline" size="sm" onClick={() => route("/")}>
              去看看主题
            </Button>
          }
        />
      ) : (
        <ListCard className="mt-4">
          {items.map((item) => (
            <div
              key={item.threadId}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" size="sm">
                    {item.board.name}
                  </Badge>
                  <a
                    href={`/t/${item.threadNumber}`}
                    className="truncate text-sm font-medium hover:underline"
                  >
                    {item.title}
                  </a>
                </div>
                <div className="mt-1 flex items-center gap-3 font-mono text-2xs text-subtle-foreground">
                  <span>@{item.author.handle}</span>
                  <span className="inline-flex items-center gap-1">
                    <Eye className="size-3" />
                    {item.viewCount}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MessageSquare className="size-3" />
                    {item.postCount}
                  </span>
                  <RelativeTime value={item.lastPostedAt} locale="zh-CN" />
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={remove.isPending}
                onClick={() => remove.mutate(item.threadId)}
              >
                取消收藏
              </Button>
            </div>
          ))}
        </ListCard>
      )}
    </div>
  );
}
