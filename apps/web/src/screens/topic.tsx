import { useEffect, useState } from "react";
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
  ListCard,
  RelativeTime,
  Segmented,
  SegmentedItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Skeleton,
  Spinner,
  Toggle,
  useToast,
} from "@flygeon/design-system";
import { useMutation, useQueryClient } from "@tanstack/preact-query";
import { useLocation } from "preact-iso";
import {
  Bell,
  BellOff,
  BellRing,
  Bookmark,
  Eye,
  Highlighter,
  History,
  HelpCircle,
  MessageSquare,
  Pencil,
  Share2,
  Trash2,
  Wrench,
} from "lucide-react";
import { apiSend } from "@/lib/api";
import {
  fetchThreadPosts,
  threadDetailFilter,
  useBoards,
  useRelatedThreads,
  useTagSuggestions,
  useThreadDetail,
} from "@/features/threads/queries";
import { heroPreviewTitle, rememberHeroThread } from "@/lib/vt";
import { useDeleteThread, usePatchThread } from "@/features/threads/mutations";
import { useThreadView } from "@/features/threads/use-thread-view";
import { useSession } from "@/features/auth/session";
import { useSetSubscription, useSetThreadStatus, useSubscription } from "@/features/search/queries";
import { useThreadRead } from "@/features/trust/use-thread-read";
import type { PostReference, ShopItem, SubscriptionMode } from "@/lib/types";
import { PostCard } from "./post-card";
import { PollCard } from "./poll-card";
import { LotteryCard } from "./lottery-card";
import { ReplyBox } from "./reply-box";
import { ProfileLink } from "./profile-link";
import { TopicRow } from "./topic-row";
import { FeaturedBadge } from "./featured-badge";
import { usePurchaseShopItem, useShop } from "@/features/community/queries";

/** 楼层顺序即接口返回的 floor 升序，不重排，否则「第 N 楼」与视觉顺序对不上 */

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

  const threadNumber = Number(threadId);
  // 记住当前是谁：返回列表时那一行才知道该接住转场里的标题
  useEffect(() => {
    if (Number.isFinite(threadNumber)) rememberHeroThread(threadNumber);
  }, [threadNumber]);

  const { user } = useSession();
  const [replyTo, setReplyTo] = useState<PostReference | null>(null);

  /** 未登录不发请求；未订阅时服务端返回 mode: null，按 normal 显示 */
  const subscription = useSubscription(threadId, Boolean(user));

  /** 读帖计时：信任等级的「读帖数量 / 读帖时长」靠它积累，只在登录态上报。 */
  useThreadRead(threadId, Boolean(user));

  /** 浏览上报游客也计，不等离开，详情成功后才发 */
  useThreadView(threadId, query.isSuccess);
  const setSubscription = useSetSubscription(threadId ?? "");

  /** 维护者工具。放在这一层而不是子组件：状态要跨作者块与标题区共用。 */
  const setThreadStatus = useSetThreadStatus();
  const threadStatusPending = setThreadStatus.isPending;
  const subscriptionMode: SubscriptionMode = subscription.data?.mode ?? "normal";

  /** hooks 必须写在 early return 之前，否则首屏与二次渲染的 hooks 顺序不一致 */
  const patchThread = usePatchThread(threadId ?? "");
  const deleteThread = useDeleteThread(threadId ?? "");
  const { route } = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const boards = useBoards();
  const toggleBookmark = useMutation<void, unknown, boolean>({
    mutationFn: (next) =>
      apiSend(next ? "PUT" : "DELETE", `/api/threads/${threadId}/bookmark`),
    onSuccess: (_data, next) => {
      void queryClient.invalidateQueries({ queryKey: ["thread", threadId] });
      void queryClient.invalidateQueries({ queryKey: ["bookmarks"] });
      toast({ title: next ? "已收藏主题" : "已取消收藏", variant: "success" });
    },
  });
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBoardId, setEditBoardId] = useState("");
  const [editTags, setEditTags] = useState<string[]>([]);
  const [editTagDraft, setEditTagDraft] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [extraPosts, setExtraPosts] = useState<NonNullable<typeof query.data>["posts"]>([]);
  const [filteredPosts, setFilteredPosts] = useState<NonNullable<typeof query.data>["posts"] | null>(null);
  const [postHasMore, setPostHasMore] = useState<boolean | null>(null);
  const [postCursor, setPostCursor] = useState<number | null>(null);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);
  const [authorOnly, setAuthorOnly] = useState(false);
  const [postSort, setPostSort] = useState<"asc" | "desc">("asc");
  const [shopOpen, setShopOpen] = useState(false);
  const [buyItem, setBuyItem] = useState<ShopItem | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [quoteText, setQuoteText] = useState<string | null>(null);

  /** 楼层里选中文字后点「引用」：回复对象设成那一层，文字作为引用块进草稿 */
  function quoteSelection(ref: PostReference, text: string) {
    setReplyTo(ref);
    setQuoteText(text);
    document.querySelector<HTMLElement>("[data-reply-box]")?.scrollIntoView({ block: "center" });
  }
  const isOwnThread = Boolean(user) && user?.handle === query.data?.thread.author.handle;
  const shop = useShop(isOwnThread);
  const purchase = usePurchaseShopItem();
  const related = useRelatedThreads(query.data?.thread.id);

  /** 键盘：j/k 上下楼层、r 回复、/ 聚焦搜索；输入框里不接管 */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (event.key === "j" || event.key === "k") {
        const floors = [...document.querySelectorAll<HTMLElement>('[id^="floor-"]')];
        if (floors.length === 0) return;
        const mid = window.innerHeight / 3;
        const index = floors.findIndex((node) => node.getBoundingClientRect().top > mid);
        const current = index === -1 ? floors.length : index;
        const next = event.key === "j" ? floors[current] : floors[Math.max(0, current - 2)];
        if (next) {
          event.preventDefault();
          next.scrollIntoView({ block: "start" });
          next.focus({ preventScroll: true });
        }
      } else if (event.key === "r") {
        const box = document.querySelector<HTMLElement>("[data-reply-box] [contenteditable], [data-reply-box] textarea");
        if (box) {
          event.preventDefault();
          box.scrollIntoView({ block: "center" });
          box.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    setExtraPosts([]);
    setFilteredPosts(null);
    setPostHasMore(null);
    setPostCursor(null);
    setAuthorOnly(false);
    setPostSort("asc");
  }, [threadId]);

  useEffect(() => {
    if (!query.isSuccess) return;
    const hash = window.location.hash;
    if (!hash.startsWith("#floor-")) return;
    const target = document.getElementById(hash.slice(1));
    if (target) {
      // JS 平滑滚动不受 CSS 的 scroll-behavior 约束，减动效要在这里自己判
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
    }
  }, [query.isSuccess, extraPosts.length, filteredPosts]);

  /** 编辑时的标签候选：和发帖页同一套后端检索，点一下填进已选区。 */
  const editTagSuggestions = useTagSuggestions(editing ? editTagDraft : "");
  const editTagMatches = (editTagSuggestions.data ?? []).filter(
    (tag) =>
      !editTags.some(
        (item) =>
          item.toLowerCase() === tag.slug.toLowerCase() ||
          item.toLowerCase() === tag.name.toLowerCase(),
      ),
  );

  if (query.isPending) {
    // 从列表点进来时标题已经在手上，先画出来让转场有节点可配对，骨架只留给正文
    const previewTitle = heroPreviewTitle(threadNumber);
    return (
      <div className="px-4 md:px-6 py-6">
        <Skeleton className="h-6 w-40" />
        {previewTitle ? (
          <h1
            data-thread-title-node
            className="mt-4 text-2xl font-semibold leading-tight tracking-tight"
            style={{ viewTransitionName: "thread-hero" }}
          >
            {previewTitle}
          </h1>
        ) : (
          <Skeleton className="mt-4 h-10 w-3/4" />
        )}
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

  const { thread, posts, poll, lottery, gateLocked, minTrustLevel } = query.data;

  if (gateLocked) {
    return (
      <div className="px-4 md:px-6 py-6">
        <h1 className="text-2xl font-semibold tracking-tight">{thread.title}</h1>
        <Banner
          variant="info"
          className="mt-4"
          title={`本主题设有阅读门槛：需要达到信任等级 Lv ${minTrustLevel ?? 1} 才能查看正文`}
          action={
            <Button variant="primary" size="sm" onClick={() => route("/trust")}>
              查看我的等级与任务
            </Button>
          }
        />
      </div>
    );
  }

  if (posts.length === 0) {
    return (
      <div className="px-4 md:px-6 py-6">
        <EmptyState title="这个主题还没有楼层" />
      </div>
    );
  }

  // 首楼是帖子正文，其余是回复。接口按 floor 升序返回，所以 [0] 一定是最小楼层。
  const [firstPost, ...defaultRestPosts] = posts;
  const activeRestPosts = filteredPosts !== null
    ? filteredPosts.filter((p) => p.floor !== 1)
    : [...defaultRestPosts, ...extraPosts];
  const hasMorePosts = postHasMore !== null ? postHasMore : Boolean(query.data.hasMorePosts);
  const nextPostCursor = postHasMore !== null ? postCursor : (query.data.nextPostCursor ?? null);

  async function reloadReplies(nextAuthorOnly: boolean, nextSort: "asc" | "desc") {
    if (!threadId) return;
    setAuthorOnly(nextAuthorOnly);
    setPostSort(nextSort);
    if (!nextAuthorOnly && nextSort === "asc") {
      setFilteredPosts(null);
      setExtraPosts([]);
      setPostHasMore(null);
      setPostCursor(null);
      return;
    }
    setLoadingMorePosts(true);
    try {
      const page = await fetchThreadPosts(threadId, {
        authorOnly: nextAuthorOnly,
        sort: nextSort,
        limit: 50,
      });
      setFilteredPosts(page.posts);
      setPostHasMore(page.hasMorePosts);
      setPostCursor(page.nextPostCursor);
    } finally {
      setLoadingMorePosts(false);
    }
  }

  async function loadMoreReplies() {
    if (!threadId || nextPostCursor === null || loadingMorePosts) return;
    setLoadingMorePosts(true);
    try {
      const page = await fetchThreadPosts(threadId, {
        afterFloor: nextPostCursor,
        authorOnly,
        sort: postSort,
        limit: 50,
      });
      if (filteredPosts !== null) {
        setFilteredPosts([...filteredPosts, ...page.posts]);
      } else {
        setExtraPosts([...extraPosts, ...page.posts]);
      }
      setPostHasMore(page.hasMorePosts);
      setPostCursor(page.nextPostCursor);
    } finally {
      setLoadingMorePosts(false);
    }
  }

  /** 优先系统分享面板；用户在面板里取消（AbortError）不算失败，也不该再复制一遍 */
  async function shareThread() {
    const url = window.location.href;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: thread.title, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: "链接已复制", variant: "success" });
    } catch {
      // 非安全上下文或剪贴板被拒：说清失败，别让按钮再变成「点了没反应」
      toast({ title: "复制失败，请手动复制地址栏链接", variant: "destructive" });
    }
  }

  /** 采纳权限只决定按钮显隐；真正校验在服务端，且不能写成 useMemo（在 early return 之后） */
  const canModerate = query.data.canModerate;
  const canManageThread = Boolean(user) && (canModerate || user?.handle === thread.author.handle);

  // 采纳是提问帖的专属动作：讨论帖里选一个「最佳答案」没有语义。
  const canMarkSolved = canManageThread && thread.kind === "question";

  // 与 canManageThread 同一套人：作者本人或维护者。服务端也是这两类。
  const canEditThread = canManageThread;
  // 删除与编辑是同一套人：作者本人或该板块的维护者。
  const canDeleteThread = canEditThread;

  /** 标签在请求里是 slug 不是显示名，回传 name 会被当成新标签重建 */
  function openEditor() {
    setEditTitle(thread.title);
    const currentBoard = boards.data?.find((b) => b.slug === thread.board.slug);
    setEditBoardId(currentBoard?.id ?? "");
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

  /** 读过且后面还有新楼层才给「上次读到」入口；读到首楼等于没读 */
  const lastRead =
    thread.readFloor !== null && thread.readFloor > 1 && thread.readFloor < thread.maxFloor
      ? thread.readFloor
      : null;

  function jumpToFloor(floor: number) {
    const target = document.getElementById(`floor-${floor}`);
    if (target) {
      target.scrollIntoView({ block: "center" });
      return;
    }
    if (hasMorePosts) {
      void loadMoreReplies();
      toast({ title: "那一楼还没加载，已加载更多楼层，再点一次" });
    }
  }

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
        {thread.kind === "lottery" ? (
          <Badge variant="primary" dot>
            抽奖
          </Badge>
        ) : null}
        {thread.isPinned ? (
          <Badge variant="warning" dot>
            置顶
          </Badge>
        ) : null}
        {thread.isFeatured ? (
          <FeaturedBadge />
        ) : null}
        {thread.isSolved ? (
          <Badge variant="success" dot>
            已解决
          </Badge>
        ) : null}
        <span className="font-mono text-2xs text-subtle-foreground">
          {thread.board.name}
        </span>
        <RelativeTime
          value={thread.createdAt}
          locale="zh-CN"
          className="font-mono text-2xs text-subtle-foreground"
        />
      </div>

      <h1
        data-thread-title-node
        className="mt-2 text-2xl font-semibold leading-tight tracking-tight"
        style={{ viewTransitionName: "thread-hero" }}
      >
        {thread.title}
      </h1>

      {poll ? <PollCard threadId={thread.id} poll={poll} locked={isLocked} /> : null}
      {lottery ? <LotteryCard threadId={thread.id} lottery={lottery} locked={isLocked} /> : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <ProfileLink handle={thread.author.handle} label={thread.author.displayName}>
          <Avatar
            name={thread.author.displayName}
            src={thread.author.avatarUrl ?? undefined}
            size="md"
            tone="primary"
          />
        </ProfileLink>
        <a
          href={`/u/${thread.author.handle}`}
          className="min-w-0 truncate text-sm font-medium hover:underline"
        >
          {thread.author.displayName}
        </a>
        <div className="ml-auto flex items-center gap-1">
          {/* 维护者工具：处置主题时必须能看见主题本身，所以放在主题页而不是后台 */}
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
          {/* 「关注」就是 spec 的四档订阅，不另造收藏概念 */}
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
          {user ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={query.data.bookmarked ? "取消收藏" : "收藏主题"}
              disabled={toggleBookmark.isPending}
              onClick={() => toggleBookmark.mutate(!query.data.bookmarked)}
            >
              <Bookmark className={query.data.bookmarked ? "fill-current text-primary-strong" : undefined} />
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="分享"
            onClick={() => void shareThread()}
          >
            <Share2 />
          </Button>
          {/* 编辑/删除是改数据的一组，与上面的关注/收藏/分享隔开，避免删除紧邻误点 */}
          {canEditThread || canDeleteThread ? (
            <Separator orientation="vertical" className="h-4" />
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
        </div>
      </div>

      {thread.tags.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-1">
          {thread.tags.map((tag) => (
            <a key={tag.slug} href={`/tags/${tag.slug}`}>
              <Badge variant="neutral" size="sm">
                #{tag.name}
              </Badge>
            </a>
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
            {canModerate && (boards.data?.length ?? 0) > 0 ? (
              <Field>
                <FieldLabel htmlFor="edit-thread-board">所属板块</FieldLabel>
                <Select value={editBoardId} onValueChange={setEditBoardId}>
                  <SelectTrigger id="edit-thread-board" aria-label="所属板块">
                    <SelectValue placeholder="选择板块" />
                  </SelectTrigger>
                  <SelectContent>
                    {(boards.data ?? []).map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : null}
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
              {editTagMatches.length > 0 ? (
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {editTagMatches.map((tag) => (
                    <Button
                      key={tag.slug}
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => addEditTag(tag.name)}
                    >
                      {tag.name}
                    </Button>
                  ))}
                </div>
              ) : null}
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
                const currentBoard = boards.data?.find((b) => b.slug === thread.board.slug);
                const boardChanged = canModerate && editBoardId !== "" && editBoardId !== currentBoard?.id;
                const titleChanged = title !== thread.title;
                const tagsChanged =
                  tags.length !== thread.tags.length ||
                  tags.some((tag) => !thread.tags.some((existing) => existing.slug === tag));
                // 一项都没动就不发请求：空 PATCH 会被 refine 拒绝。
                if (!titleChanged && !tagsChanged && !boardChanged) {
                  setEditing(false);
                  return;
                }
                patchThread.mutate(
                  {
                    ...(titleChanged ? { title } : {}),
                    ...(tagsChanged ? { tags } : {}),
                    ...(boardChanged ? { boardId: editBoardId } : {}),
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

      <div className="mt-4">
        {/* 首楼按文章排：作者行已经在页头，这里不出楼层卡与头像；采纳只对回复开放 */}
        <PostCard
          post={firstPost}
          threadId={thread.id}
          isBest={firstPost.id === thread.solvedPostId}
          canMarkSolved={canMarkSolved && firstPost.floor !== 1}
          onReply={setReplyTo}
          onQuote={quoteSelection}
          variant="article"
        />
      </div>

      {/* 观看与回复数贴在文章末尾、回复列表之前 */}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-1 font-mono text-2xs tabular-nums text-muted-foreground">
          <Eye className="size-3.5" />
          {thread.viewCount}
        </span>
        <span className="inline-flex items-center gap-1 font-mono text-2xs tabular-nums text-muted-foreground">
          <MessageSquare className="size-3.5" />
          {thread.postCount}
        </span>
        {lastRead !== null ? (
          <Button variant="outline" size="xs" onClick={() => jumpToFloor(lastRead)}>
            <History />
            上次读到 #{lastRead}
          </Button>
        ) : null}
        {isOwnThread && (shop.data?.items.length ?? 0) > 0 ? (
          <Button variant="ghost" size="xs" onClick={() => setShopOpen(true)}>
            <Highlighter />
            {thread.highlighted ? "延长高亮" : "高亮主题"}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="快捷键"
          onClick={() => setShortcutsOpen(true)}
        >
          <HelpCircle />
        </Button>
      </div>

      <Dialog open={shopOpen} onOpenChange={setShopOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>高亮这个主题</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2 py-2">
            {(shop.data?.items ?? []).map((item) => (
              <Button
                key={item.id}
                variant={buyItem?.id === item.id ? "primary" : "outline"}
                className="h-auto justify-between px-3 py-2"
                onClick={() => setBuyItem(item)}
              >
                <span>{item.title}</span>
                <span className="font-mono text-xs">
                  {item.price} {shop.data?.currency.name ?? ""} · {item.durationDays} 天
                </span>
              </Button>
            ))}
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setShopOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={!buyItem || purchase.isPending}
              onClick={() => {
                if (!buyItem) return;
                purchase.mutate(
                  { itemId: buyItem.id, threadId: thread.id },
                  {
                    onSuccess: () => {
                      setShopOpen(false);
                      setBuyItem(null);
                      void queryClient.invalidateQueries(threadDetailFilter(thread.id));
                      void queryClient.invalidateQueries({ queryKey: ["profile-threads", user?.handle ?? ""] });
                      toast({ title: "购买成功", variant: "success" });
                    },
                    onError: (error) => toast({ title: error.message, variant: "destructive" }),
                  },
                );
              }}
            >
              {purchase.isPending ? <Spinner className="size-4" /> : null}
              购买
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>快捷键</DialogTitle>
          </DialogHeader>
          <dl className="flex flex-col gap-2 py-2 text-sm">
            {[
              { key: "j", text: "下一楼" },
              { key: "k", text: "上一楼" },
              { key: "r", text: "跳到回复框" },
              { key: "/", text: "聚焦搜索" },
              { key: "⌘/Ctrl + K", text: "聚焦搜索" },
            ].map((item) => (
              <div key={item.key} className="flex items-center gap-4">
                <dt className="min-w-20 rounded-xs border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-2xs text-foreground">
                  {item.key}
                </dt>
                <dd className="text-muted-foreground">{item.text}</dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>

      {activeRestPosts.length > 0 || authorOnly || postSort === "desc" ? (
        <>
          <Separator className="mt-8" />
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-medium">回复 {Math.max(0, thread.postCount - 1)}</h2>
            <div className="flex items-center gap-2">
              <Toggle
                variant="outline"
                size="sm"
                pressed={authorOnly}
                onPressedChange={() => void reloadReplies(!authorOnly, postSort)}
                disabled={loadingMorePosts}
              >
                只看楼主
              </Toggle>
              <Segmented
                value={postSort}
                onValueChange={(value) => {
                  const next = value === "desc" ? "desc" : "asc";
                  void reloadReplies(authorOnly, next);
                }}
              >
                <SegmentedItem value="asc">正序</SegmentedItem>
                <SegmentedItem value="desc">倒序</SegmentedItem>
              </Segmented>
            </div>
          </div>
        </>
      ) : null}

      <div className="fds-stagger mt-2 space-y-2">
        {activeRestPosts.map((post) => (
          <PostCard
            key={post.id}
            post={post}
            threadId={thread.id}
            isBest={post.id === thread.solvedPostId}
            canMarkSolved={canMarkSolved}
            onReply={setReplyTo}
            onQuote={quoteSelection}
          />
        ))}
      </div>

      {hasMorePosts ? (
        <div className="mt-4 flex justify-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loadingMorePosts}
            onClick={() => void loadMoreReplies()}
          >
            {loadingMorePosts ? <Spinner className="size-3.5" /> : null}
            加载更多楼层
          </Button>
        </div>
      ) : null}

      <div className="mt-6">
        <ReplyBox
          threadId={thread.id}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          quoteText={quoteText}
          onQuoteConsumed={() => setQuoteText(null)}
        />
      </div>

      {(related.data?.threads.length ?? 0) > 0 ? (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-medium">相关主题</h2>
          <ListCard>
            {related.data?.threads.map((item) => (
              <TopicRow key={item.id} thread={item} />
            ))}
          </ListCard>
        </section>
      ) : null}
    </div>
  );
}
