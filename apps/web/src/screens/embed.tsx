import { useEffect, useRef } from "react";
import { Avatar, Badge, Card, CardContent, CardHeader, CardTitle, RelativeTime, Skeleton } from "@flygeon/design-system";
import { useThreadDetail } from "@/features/threads/queries";

/** 嵌入视图是不套外壳的只读卡片：点标题在新标签打开完整页，高度靠 postMessage 报给父页面 */

/** 高度消息的协议名。父页面据此过滤掉无关的 message。 */
const HEIGHT_MESSAGE = "tiez:height";

export interface EmbedScreenProps {
  params?: { id?: string };
  id?: string;
}

export function EmbedScreen({ params, id }: EmbedScreenProps) {
  const threadId = id ?? params?.id;
  const query = useThreadDetail(threadId);
  const rootRef = useRef<HTMLDivElement | null>(null);

  /** 用 ResizeObserver 而非一次测量：内容异步到达后高度才稳定；目标 origin 用 "*" 因为嵌入方未知 */
  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;

    const report = () => {
      const height = Math.ceil(node.getBoundingClientRect().height);
      // 只在有父窗口时发：直接打开这一页时 window.parent === window。
      if (window.parent !== window) {
        window.parent.postMessage({ type: HEIGHT_MESSAGE, height }, "*");
      }
    };

    report();
    const observer = new ResizeObserver(report);
    observer.observe(node);
    return () => observer.disconnect();
  }, [query.data]);

  if (query.isPending) {
    return (
      <div ref={rootRef} className="p-4">
        <Skeleton className="h-6 w-3/4" />
        <Skeleton className="mt-2 h-4 w-1/2" />
        <Skeleton className="mt-3 h-16 w-full" />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div ref={rootRef} className="p-4 text-sm text-muted-foreground">主题不存在或不可见</div>
    );
  }

  const { thread, posts } = query.data;
  const firstPost = posts[0];

  return (
    <div ref={rootRef} className="bg-background p-2">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            {thread.isSolved ? (
              <Badge variant="success" size="sm" dot>
                已解决
              </Badge>
            ) : null}
            <span className="font-mono text-2xs text-subtle-foreground">
              {thread.board.name}
            </span>
          </div>
          {/* 嵌入页在 iframe 里：标题必须 target="_blank" 打开完整论坛，不能在那个小框里加载 */}
          <CardTitle className="mt-1">
            <a
              href={`/t/${thread.number}`}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline"
            >
              {thread.title}
            </a>
          </CardTitle>
        </CardHeader>

        <CardContent className="space-y-2">
          <div className="flex items-center gap-2">
            <Avatar
              name={thread.author.displayName}
              src={thread.author.avatarUrl ?? undefined}
              size="xs"
            />
            <span className="text-xs font-medium">{thread.author.displayName}</span>
            <RelativeTime
              value={thread.createdAt}
              locale="zh-CN"
              className="font-mono text-2xs text-subtle-foreground"
            />
            <span className="ml-auto font-mono text-2xs tabular-nums text-subtle-foreground">
              {thread.postCount} 回复
            </span>
          </div>

          {firstPost ? (
            <div
              className="fds-prose line-clamp-4"
              dangerouslySetInnerHTML={{ __html: firstPost.bodyHtml }}
            />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}