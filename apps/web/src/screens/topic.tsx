import { useState } from "react";
import {
  Avatar,
  Badge,
  Banner,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Field,
  FieldError,
  FieldLabel,
  Input,
  RelativeTime,
  Skeleton,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { Bell, BellOff, BellRing, Eye, MessageSquare, Pencil, Share2, Trash2, Wrench } from "lucide-react";
import { useDeleteThread, usePatchThread, useThreadDetail } from "@/features/threads/queries";
import { useSession } from "@/features/auth/session";
import { useSetSubscription, useSetThreadStatus, useSubscription } from "@/features/search/queries";
import { useThreadRead } from "@/features/trust/use-thread-read";
import type { PostReference, SubscriptionMode } from "@/lib/types";
import { PostCard } from "./post-card";
import { PollCard } from "./poll-card";
import { ReplyBox } from "./reply-box";

/**
 * 主题详情。
 *
 * 楼层顺序就是接口返回的顺序（按 floor 升序），不在这里重排 ——
 * 分页时重排会让「第 N 楼」和视觉顺序对不上。
 */

/** 四档订阅的人话说法。normal 是「只提醒我被回复」，与通知的 reply 事件对应。 */
const SUBSCRIPTION_LABELS: Record<SubscriptionMode, string> = {
  watching: "全部提醒",
  tracking: "每条回复都提醒",
  normal: "只提醒我",
  muted: "不提醒",
};

export interface TopicScreenProps {
  params?: { id?: string };
  id?: string;
}

export function TopicScreen({ params, id }: TopicScreenProps) {
  const threadId = id ?? params?.id;
  const query = useThreadDetail(threadId);

  const { user } = useSession();
  const [replyTo, setReplyTo] = useState<PostReference | null>(null);

  /**
   * 订阅档位。
   *
   * 未登录时不发请求（enabled），首次进入未订阅的主题时服务端返回 mode: null，
   * 这里按 normal 显示 —— 「什么都没设」与「只提醒我」在行为上一致，
   * 没必要让用户先看到「未订阅」再点一次。
   */
  const subscription = useSubscription(threadId, Boolean(user));

  /** 读帖计时：信任等级的「读帖数量 / 读帖时长」靠它积累，只在登录态上报。 */
  useThreadRead(threadId, Boolean(user));
  const setSubscription = useSetSubscription(threadId ?? "");

  /** 维护者工具。放在这一层而不是子组件：状态要跨作者块与标题区共用。 */
  const setThreadStatus = useSetThreadStatus();
  const threadStatusPending = setThreadStatus.isPending;
  const subscriptionMode: SubscriptionMode = subscription.data?.mode ?? "normal";

  /**
   * 改标题 / 标签。
   *
   * 状态提到这一层是因为 early return 在下面：hooks 一旦写在 return 之后，
   * 首屏与二次渲染的 hooks 顺序就会不一致。
   */
  const patchThread = usePatchThread(threadId ?? "");
  const deleteThread = useDeleteThread(threadId ?? "");
  const { route } = useLocation();
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editTags, setEditTags] = useState<string[]>([]);
  const [editTagDraft, setEditTagDraft] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  if (query.isPending) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-4 h-10 w-3/4" />
        <Skeleton className="mt-2 h-5 w-1/3" />
        <Skeleton className="mt-6 h-64 w-full" />
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Banner
          variant="destructive"
          title="没能加载这个主题"
          action={
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              重试
            </Button>
          }
        >
          {query.error instanceof Error ? query.error.message : "请稍后再试"}
        </Banner>
      </div>
    );
  }

  const { thread, posts, poll } = query.data;

  if (posts.length === 0) {
    return (
      <div className="px-4 md:px-6 py-6">
        <EmptyState title="这个主题还没有楼层" />
      </div>
    );
  }

  // 首楼是帖子正文，其余是回复。接口按 floor 升序返回，所以 [0] 一定是最小楼层。
  const [firstPost, ...restPosts] = posts;

  /**
   * 采纳权限由主题作者或维护者持有。
   *
   * 这是「显不显示按钮」的判断，不是安全边界 —— 真正的校验在服务端。
   * 前端算它只有一个理由：不给没权限的人看一个点下去必然 403 的按钮。
   * 不能写成 useMemo：它在 early return 之后，hooks 顺序会变。
   */
  const canModerate = query.data.canModerate;
  const canManageThread = Boolean(user) && (canModerate || user?.handle === thread.author.handle);

  // 采纳是提问帖的专属动作：讨论帖里选一个「最佳答案」没有语义。
  const canMarkSolved = canManageThread && thread.kind === "question";

  // 与 canManageThread 同一套人：作者本人或维护者。服务端也是这两类。
  const canEditThread = canManageThread;
  // 删除与编辑是同一套人：作者本人或该板块的维护者。
  const canDeleteThread = canEditThread;

  /**
   * 标签在请求里是 slug，不是显示名。
   *
   * 服务端 attachTags 把收到的字符串一律小写当 slug 用，显示名只存在 tags.name 里；
   * 把 name 回传过去，改过名的标签会被当成一个新标签重新建一行。
   */
  function openEditor() {
    setEditTitle(thread.title);
    setEditTags(thread.tags.map((tag) => tag.slug));
    setEditTagDraft("");
    setEditError(null);
    setEditing(true);
  }

  function addEditTag(raw: string) {
    const value = raw.trim().toLowerCase();
    if (!value) return;
    if (editTags.some((tag) => tag.toLowerCase() === value.toLowerCase())) {
      setEditTagDraft("");
      return;
    }
    setEditTags([...editTags, value]);
    setEditTagDraft("");
  }

  const isLocked = thread.status === "locked";

  return (
    <div className="px-4 md:px-6 py-6">
      <Breadcrumb className="mb-4">
        <BreadcrumbList className="text-2xs text-subtle-foreground">
          <BreadcrumbItem>
            <BreadcrumbLink href="/">全部主题</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbLink href={`/b/${thread.board.slug}`}>{thread.board.name}</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage className="max-w-md truncate">{thread.title}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <div className="flex flex-wrap items-center gap-2">
        {thread.kind === "question" ? (
          <Badge variant="info" dot>
            提问
          </Badge>
        ) : null}
        {thread.kind === "announcement" ? (
          <Badge variant="primary" dot>
            公告
          </Badge>
        ) : null}
        {thread.kind === "poll" ? (
          <Badge variant="outline" dot>
            投票
          </Badge>
        ) : null}
        {thread.isPinned ? (
          <Badge variant="warning" dot>
            置顶
          </Badge>
        ) : null}
        {thread.isFeatured ? (
          <Badge variant="primary" dot>
            精华
          </Badge>
        ) : null}
        {thread.isSolved ? (
          <Badge variant="success" dot>
            已解决
          </Badge>
        ) : null}
        <span className="font-mono text-2xs uppercase tracking-widest text-subtle-foreground">
          {thread.board.name}
        </span>
        <RelativeTime
          value={thread.createdAt}
          locale="zh-CN"
          className="font-mono text-2xs text-subtle-foreground"
        />
      </div>

      <h1 className="mt-2 text-2xl font-semibold leading-tight tracking-tight">
        {thread.title}
      </h1>

      {poll ? <PollCard threadId={thread.id} poll={poll} locked={isLocked} /> : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Avatar
          name={thread.author.displayName}
          src={thread.author.avatarUrl ?? undefined}
          size="md"
          tone="primary"
        />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{thread.author.displayName}</p>
          <p className="truncate font-mono text-2xs text-subtle-foreground">
            @{thread.author.handle}
          </p>
        </div>
        {thread.author.title ? <Badge variant="outline" size="sm">{thread.author.title}</Badge> : null}
        <div className="ml-auto flex items-center gap-1">
          {/*
            维护者工具：置顶 / 精华 / 锁定 / 归档。
            放在主题页而不是后台：处置主题时必须能看见主题本身，
            去后台搜一遍再回来是两次上下文切换。
          */}
          {canModerate ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="管理这条主题">
                  <Wrench />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>管理主题</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={threadStatusPending}
                  onSelect={() => setThreadStatus.mutate({ threadId: thread.id, pinned: !thread.isPinned })}
                >
                  {thread.isPinned ? "取消置顶" : "置顶"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={threadStatusPending}
                  onSelect={() => setThreadStatus.mutate({ threadId: thread.id, featured: !thread.isFeatured })}
                >
                  {thread.isFeatured ? "取消精华" : "设为精华"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={threadStatusPending}
                  onSelect={() => setThreadStatus.mutate({ threadId: thread.id, locked: !isLocked })}
                >
                  {isLocked ? "取消锁定" : "锁定主题"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {/*
            「关注」就是 spec 的四档订阅，不另造一个收藏概念 ——
            两个都存「我想跟进这个主题」，分两处只会让用户怀疑哪个才生效。
          */}
          {user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`关注：${SUBSCRIPTION_LABELS[subscriptionMode]}`}
                  disabled={setSubscription.isPending}
                >
                  {subscriptionMode === "muted" ? <BellOff /> : null}
                  {subscriptionMode === "normal" ? <Bell /> : null}
                  {subscriptionMode === "tracking" || subscriptionMode === "watching" ? (
                    <BellRing />
                  ) : null}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>关注这条主题</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {(Object.keys(SUBSCRIPTION_LABELS) as SubscriptionMode[]).map((mode) => (
                  <DropdownMenuItem
                    key={mode}
                    onSelect={() => setSubscription.mutate(mode)}
                  >
                    {SUBSCRIPTION_LABELS[mode]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {canEditThread ? (
            <Button variant="ghost" size="icon-sm" aria-label="编辑主题" onClick={openEditor}>
              <Pencil />
            </Button>
          ) : null}
          {canDeleteThread ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="删除主题"
              onClick={() => setDeleting(true)}
            >
              <Trash2 />
            </Button>
          ) : null}
          <Button variant="ghost" size="icon-sm" aria-label="分享">
            <Share2 />
          </Button>
        </div>
      </div>

      {thread.tags.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-1">
          {thread.tags.map((tag) => (
            <Badge key={tag.slug} variant="outline" size="sm">
              {tag.name}
            </Badge>
          ))}
        </div>
      ) : null}

      <Dialog
        open={editing}
        onOpenChange={(open) => {
          if (!open) setEditing(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑主题</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Field>
              <FieldLabel htmlFor="edit-thread-title">标题</FieldLabel>
              <Input
                id="edit-thread-title"
                name="title"
                value={editTitle}
                onInput={(event) => setEditTitle((event.target as HTMLInputElement).value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="edit-thread-tag">标签</FieldLabel>
              <div className="flex flex-wrap items-center gap-1">
                {editTags.map((tag) => (
                  <Button
                    key={tag}
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setEditTags(editTags.filter((item) => item !== tag))}
                  >
                    {thread.tags.find((existing) => existing.slug === tag)?.name ?? tag}
                  </Button>
                ))}
              </div>
              <Input
                id="edit-thread-tag"
                name="tagInput"
                value={editTagDraft}
                placeholder="输入后按回车添加"
                onInput={(event) => setEditTagDraft((event.target as HTMLInputElement).value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addEditTag(editTagDraft);
                  }
                }}
              />
              {editError ? <FieldError>{editError}</FieldError> : null}
            </Field>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setEditing(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={patchThread.isPending}
              onClick={() => {
                setEditError(null);
                const title = editTitle.trim();
                const tags = editTags;
                const titleChanged = title !== thread.title;
                const tagsChanged =
                  tags.length !== thread.tags.length ||
                  tags.some((tag) => !thread.tags.some((existing) => existing.slug === tag));
                // 一项都没动就不发请求：空 PATCH 会被 refine 拒绝。
                if (!titleChanged && !tagsChanged) {
                  setEditing(false);
                  return;
                }
                patchThread.mutate(
                  {
                    ...(titleChanged ? { title } : {}),
                    ...(tagsChanged ? { tags } : {}),
                  },
                  {
                    onSuccess: () => setEditing(false),
                    onError: (error) => {
                      setEditError(
                        error instanceof Error ? error.message : "保存失败，请重试",
                      );
                    },
                  },
                );
              }}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="删除这个主题？"
        description="删除后主题与所有回复都不再出现在列表、搜索与订阅里。这一步不可撤销。"
        confirmLabel="删除"
        tone="destructive"
        loading={deleteThread.isPending}
        onConfirm={() => {
          deleteThread.mutate(undefined, {
            onSuccess: () => {
              setDeleting(false);
              route("/");
            },
          });
        }}
      />

      {thread.isSolved ? (
        <Banner variant="success" title="这个问题已经有答案" className="mt-4">
          被采纳的楼层已用绿色标出，可直接跳到那里看结论
        </Banner>
      ) : null}

      <div className="mt-4 space-y-2">
        {/* 采纳权限：主题作者或维护者，且不能采纳首楼（首楼是问题本身）。 */}
        <PostCard
          post={firstPost}
          threadId={thread.id}
          isBest={firstPost.id === thread.solvedPostId}
          canMarkSolved={canMarkSolved && firstPost.floor !== 1}
          onReply={setReplyTo}
        />
        {restPosts.map((post) => (
          <PostCard
            key={post.id}
            post={post}
            threadId={thread.id}
            isBest={post.id === thread.solvedPostId}
            canMarkSolved={canMarkSolved}
            onReply={setReplyTo}
          />
        ))}
      </div>

      <div className="mt-3 flex items-center gap-3">
        <span className="inline-flex items-center gap-1 font-mono text-2xs tabular-nums text-muted-foreground">
          <Eye className="size-3.5" />
          {thread.viewCount}
        </span>
        <span className="inline-flex items-center gap-1 font-mono text-2xs tabular-nums text-muted-foreground">
          <MessageSquare className="size-3.5" />
          {thread.postCount}
        </span>
      </div>

      <div className="mt-6">
        <ReplyBox
          threadId={thread.id}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
        />
      </div>
    </div>
  );
}
