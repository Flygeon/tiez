import { Avatar, Badge, RelativeTime } from "@flygeon/design-system";
import { BarChart3, CheckCircle2, Eye, HelpCircle, Megaphone, MessageSquare, Pin, Sparkles } from "lucide-react";
import type { ThreadListItem } from "@/lib/types";

/**
 * 列表里的一行主题。
 *
 * 这是 spec 7.3 说的「伪组件」：它不放进设计系统，因为设计系统里
 * 没有「主题行」这个概念（ArticleCard 是内容卡，语义不同）。
 * 但它完全由现成组件拼成 —— Avatar、Badge、RelativeTime、排版类 ——
 * 没有一个原生控件，也没有引入任何外部资源。
 */

function StatusBadges({ thread }: { thread: ThreadListItem }) {
  return (
    <>
      {thread.kind === "question" ? (
        <Badge variant="info" dot>
          <HelpCircle />
          提问
        </Badge>
      ) : null}
      {thread.kind === "announcement" ? (
        <Badge variant="primary" dot>
          <Megaphone />
          公告
        </Badge>
      ) : null}
      {thread.kind === "poll" ? (
        <Badge variant="outline" dot>
          <BarChart3 />
          投票
        </Badge>
      ) : null}
      {thread.isPinned ? (
        <Badge variant="warning" dot>
          <Pin />
          置顶
        </Badge>
      ) : null}
      {thread.isFeatured ? (
        <Badge variant="primary" dot>
          <Sparkles />
          精华
        </Badge>
      ) : null}
      {thread.isSolved ? (
        <Badge variant="success" dot>
          <CheckCircle2 />
          已解决
        </Badge>
      ) : null}
    </>
  );
}

export interface TopicRowProps {
  thread: ThreadListItem;
  /** 紧凑密度下少显示一行摘要与标签。 */
  compact?: boolean;
}

export function TopicRow({ thread, compact = false }: TopicRowProps) {
  return (
    // 行本身不再带边框与圆角 —— 外框和分隔线归 ListCard 管。
    // 一行的职责是「可点击的区域」，不是「一张卡」。
    <a href={`/t/${thread.id}`} className="flex gap-3 px-4 py-3 hover:bg-card-hover">
      <Avatar
        name={thread.author.displayName}
        src={thread.author.avatarUrl ?? undefined}
        size={compact ? "xs" : "sm"}
        tone="neutral"
        className="mt-0.5 shrink-0"
      />

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <StatusBadges thread={thread} />
          <span className="font-mono text-2xs uppercase tracking-widest text-subtle-foreground">
            {thread.board.name}
          </span>
          <h3 className="min-w-0 text-sm font-medium leading-snug">{thread.title}</h3>
        </div>

        {!compact && thread.tags.length > 0 ? (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {thread.tags.map((tag) => (
              <Badge key={tag.slug} variant="outline" size="sm">
                {tag.name}
              </Badge>
            ))}
          </div>
        ) : null}

        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="truncate">
            {thread.author.displayName}
            <span className="ml-1 font-mono text-2xs text-subtle-foreground">
              @{thread.author.handle}
            </span>
            {thread.author.title ? (
              <Badge variant="outline" size="sm" className="ml-1.5 align-middle">
                {thread.author.title}
              </Badge>
            ) : null}
          </span>
          <RelativeTime value={thread.lastPostedAt} locale="zh-CN" />
          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
            <MessageSquare className="size-3.5" />
            {thread.postCount}
          </span>
          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
            <Eye className="size-3.5" />
            {thread.viewCount}
          </span>
        </div>
      </div>
    </a>
  );
}
