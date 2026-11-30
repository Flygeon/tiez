import { Avatar, Badge, ListCard, RelativeTime, Skeleton, cn } from "@flygeon/design-system";
import {
  BarChart3,
  CheckCircle2,
  HelpCircle,
  Megaphone,
  Pin,
} from "lucide-react";
import { heroNameFor, preloadTopicScreen } from "@/lib/vt";
import type { ThreadListItem } from "@/lib/types";
import { ProfileLink } from "./profile-link";
import { FeaturedBadge } from "./featured-badge";

/** 一行主题只用设计系统组件拼装，不引入原生控件或外部资源 */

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
        <FeaturedBadge />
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

/**
 * 列头：与 TopicRow 共用同一套列宽，放在卡片外面直接贴着页面背景。
 * 标签与数字都按列居中——右对齐时单个数字会贴到列右缘，看着像落在表头旁边。
 */
export function TopicRowHeader() {
  return (
    <div className="flex items-center justify-between gap-2 px-4 pb-2 text-xs text-subtle-foreground">
      <span>话题</span>
      <span className="flex shrink-0 items-center gap-2">
        <span className="w-8" aria-hidden />
        <span className="w-12 text-center">回复</span>
        <span className="hidden w-14 text-center sm:block">浏览量</span>
        <span className="hidden w-18 text-center sm:block">活动</span>
      </span>
    </div>
  );
}

/** 列表骨架：与 TopicRow 同列宽同行高，数据到手时版面不跳 */
export function TopicListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <>
      <TopicRowHeader />
      <ListCard>
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="mt-2 h-4 w-1/3" />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="flex w-8 justify-center">
                <Skeleton className="size-8 rounded-full" />
              </span>
              <span className="flex w-12 justify-center">
                <Skeleton className="h-4 w-6" />
              </span>
              <span className="hidden w-14 justify-center sm:flex">
                <Skeleton className="h-4 w-8" />
              </span>
              <span className="hidden w-18 justify-center sm:flex">
                <Skeleton className="h-4 w-12" />
              </span>
            </div>
          </div>
        ))}
      </ListCard>
    </>
  );
}

export interface TopicRowProps {
  thread: ThreadListItem;
}

export function TopicRow({ thread }: TopicRowProps) {
  // readFloor 为 null 是没读过（或未登录），不算「有新回复」，避免满屏角标
  const unread = thread.readFloor !== null ? Math.max(0, thread.maxFloor - thread.readFloor) : 0;
  return (
    // 行内标签也是链接，<a> 套 <a> 非法，故整行可点靠铺一层绝对定位链接而非包住整行
    <div
      data-hero-thread={thread.number}
      data-hero-title={thread.title}
      style={{ viewTransitionName: heroNameFor(thread.number) }}
      className={cn(
        "fds-row-accent group relative px-4 py-3 transition-colors hover:bg-card-hover active:bg-surface-muted",
        thread.highlighted && "bg-warning-subtle",
      )}
    >
      <a
        href={`/t/${thread.number}`}
        aria-label={thread.title}
        data-hero-link
        onPointerEnter={preloadTopicScreen}
        className="absolute inset-0"
      />
      <div className="pointer-events-none flex min-w-0 items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold leading-snug">
            <span
              className="min-w-0 font-medium transition-colors group-hover:text-primary-strong"
            >
              {thread.title}
            </span>
            <StatusBadges thread={thread} />
            {unread > 0 ? (
              <Badge variant="primary" size="sm">
                {unread} 新
              </Badge>
            ) : null}
          </h3>

          {/* 板块、作者与标签同一行：标签单独成行会把行高撑开，扫读要多跳一次视线 */}
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <Badge variant="neutral" size="sm">
              {thread.board.name}
            </Badge>
            {/* 只显示名不跟 @handle：列表行是扫读用的，一行塞两个身份标识会让人不知道先读哪个 */}
            <span className="truncate">{thread.author.displayName}</span>
            {thread.tags.map((tag) => (
              // relative + pointer-events-auto 缺一不可：绝对定位的整行链接会盖住静态内容，靠定位与 DOM 顺序才让点击落到标签
              <a
                key={tag.slug}
                href={`/tags/${tag.slug}`}
                className="relative pointer-events-auto"
              >
                <Badge variant="neutral" size="sm">
                  #{tag.name}
                </Badge>
              </a>
            ))}
          </div>
        </div>

        {/* 表格式：列宽与 TopicRowHeader 一致，数字右对齐、由列头表意，行内不再放图标 */}
        <div className="flex shrink-0 items-center gap-2">
          <span className="flex w-8 shrink-0 justify-center">
            {/* 同行内标签：relative + pointer-events-auto 才能从整行链接手里收回点击 */}
            <ProfileLink
              handle={thread.author.handle}
              label={thread.author.displayName}
              className="relative pointer-events-auto"
            >
              <Avatar
                name={thread.author.displayName}
                src={thread.author.avatarUrl ?? undefined}
                size="sm"
                tone="neutral"
              />
            </ProfileLink>
          </span>
          <span className="w-12 text-center text-sm font-mono tabular-nums text-muted-foreground">
            {thread.postCount}
          </span>
          {/* 窄屏只留头像与回复数：三列固定宽度会把标题挤到只剩几个字 */}
          <span className="hidden w-14 text-center text-sm font-mono tabular-nums text-muted-foreground sm:block">
            {thread.viewCount}
          </span>
          <RelativeTime
            value={thread.lastPostedAt}
            locale="zh-CN"
            className="hidden w-18 text-center text-xs text-subtle-foreground sm:block"
          />
        </div>
      </div>
    </div>
  );
}
