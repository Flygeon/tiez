import { useEffect, useRef } from "react";
import { Avatar, Badge, Card, CardContent, CardHeader, CardTitle, RelativeTime, Skeleton } from "@flygeon/design-system";
import { useThreadDetail } from "@/features/threads/queries";

/**
 * 嵌入视图：一个主题的只读紧凑卡片，专给 iframe 用。
 *
 * 和其它屏幕的区别：
 *   1. **不套外壳**（/embed 在 app.tsx 的 BARE_PATHS 里）—— 嵌入方要的是一张卡片，不是侧栏。
 *   2. **只读**：没有回复框、点赞、编辑。点标题在新标签打开完整页。
 *   3. **高度自适应**：把自己测出的高度 postMessage 给父页面。
 *      iframe 没法自己改父页面的高度，这是唯一可行的方法。
 */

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

  /**
   * 把自身高度报给父页面。
   *
   * 用 ResizeObserver 而不是 window.onload + 一次测量：内容会异步加载
   * （先骨架后正文），高度在数据到达后才稳定下来。
   * 目标 origin 用 "*"：嵌入方是任意站点，我们不知道它会从哪里嵌。
   * 这条消息只含一个数字，不泄漏任何内容。
   */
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
            <span className="font-mono text-2xs uppercase tracking-widest text-subtle-foreground">
              {thread.board.name}
            </span>
          </div>
          {/*
            标题用 target="_blank"：嵌入页在 iframe 里，
            把完整论坛加载进那个小框里没有任何意义。
          */}
          <CardTitle className="mt-1">
            <a
              href={`/t/${thread.id}`}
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