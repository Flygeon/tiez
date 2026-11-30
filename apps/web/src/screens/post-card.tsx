import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/preact-query";
import {
  Avatar,
  Badge,
  Banner,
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
  DropdownMenuTrigger,
  Field,
  FieldLabel,
  Reaction,
  RelativeTime,
  Segmented,
  SegmentedItem,
  Spinner,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useToast,
} from "@flygeon/design-system";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Coins,
  CornerDownRight,
  Ellipsis,
  Flag,
  Pencil,
  Quote,
  Sparkles,
  Trash2,
} from "lucide-react";
import { apiGet, ApiError } from "@/lib/api";
import {
  useCreateReport,
  useDeletePost,
  useMarkSolved,
  useToggleReaction,
  useUpdatePost,
} from "@/features/posts/mutations";
import { useSession } from "@/features/auth/session";
import { usePublicConfig } from "@/features/search/queries";
import { MarkdownEditor } from "@/features/markdown/markdown-editor";
import type { Post, PostReference } from "@/lib/types";
import { QuoteBlock } from "./quote-block";
import { PostRewardList, RewardDialog } from "./reward-dialog";
import { ProfileLink } from "./profile-link";

/** 正文是服务端 sanitize 过的 HTML；能否改/删/采纳全由服务端在响应里给，前端不重算 */

/** 举报理由词表与服务端 REPORT_REASONS（moderation/service.ts）一一对应，表外的值会被拒收 */
const REPORT_REASONS = ["垃圾广告", "辱骂攻击", "离题内容", "其它"];

const ROLE_LABELS: Record<string, string> = {
  moderator: "维护者",
  admin: "管理员",
  veteran: "资深",
  member: "成员",
};

export interface PostCardProps {
  post: Post;
  threadId: string;
  /** 是否是主题的被采纳答案。 */
  isBest?: boolean;
  /** 当前用户能不能采纳这一层（主题作者或维护者，且不是首楼）。 */
  canMarkSolved?: boolean;
  /** 点「回复」时把这一层交给回复框。 */
  onReply?: (reference: PostReference) => void;
  /** 选中正文里的文字后点「引用」。 */
  onQuote?: (reference: PostReference, text: string) => void;
  /** article：主题首楼，作者信息已在页头，这里只出正文与操作；floor：普通楼层卡。 */
  variant?: "floor" | "article";
}

export function PostCard({
  post,
  threadId,
  isBest = false,
  canMarkSolved = false,
  onReply,
  onQuote,
  variant = "floor",
}: PostCardProps) {
  const { user } = useSession();
  const toggleReaction = useToggleReaction(threadId);
  const updatePost = useUpdatePost(threadId);
  const deletePost = useDeletePost(threadId);
  const markSolved = useMarkSolved(threadId);
  const createReport = useCreateReport();

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.bodyMd);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [rewarding, setRewarding] = useState(false);
  /** 灯箱：这一层正文里的全部图片与当前序号，左右切换在同一层内 */
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null);
  const lightboxSrc = lightbox ? (lightbox.images[lightbox.index] ?? null) : null;
  const [selection, setSelection] = useState("");
  const [showBlocked, setShowBlocked] = useState(false);

  function stepLightbox(delta: number) {
    setLightbox((current) =>
      current
        ? { ...current, index: (current.index + delta + current.images.length) % current.images.length }
        : current,
    );
  }

  /** 选区必须完整落在这一层正文里才算，跨楼层拖选不给引用 */
  function captureSelection() {
    const container = proseRef.current;
    const picked = window.getSelection();
    if (!container || !picked || picked.isCollapsed || picked.rangeCount === 0) {
      setSelection("");
      return;
    }
    const range = picked.getRangeAt(0);
    setSelection(container.contains(range.commonAncestorContainer) ? picked.toString().trim() : "");
  }
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const proseRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();
  const { data: config } = usePublicConfig();

  const revisionsQuery = useQuery<{
    revisions: Array<{
      id: string;
      bodyMd: string;
      bodyHtml: string;
      editor: { handle: string; displayName: string };
      createdAt: string;
    }>;
  }>({
    queryKey: ["post-revisions", post.id],
    queryFn: () => apiGet(`/api/posts/${post.id}/revisions`),
    enabled: revisionsOpen,
  });

  useEffect(() => {
    const container = proseRef.current;
    if (!container) return;
    const blocks = container.querySelectorAll<HTMLPreElement>("pre");
    for (const pre of blocks) {
      if (pre.dataset.copyBound === "1") continue;
      pre.dataset.copyBound = "1";
      pre.style.position = "relative";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "复制";
      btn.className =
        "absolute right-2 top-2 rounded-xs border border-border bg-surface px-2 py-0.5 font-sans text-2xs text-muted-foreground hover:text-foreground";
      btn.addEventListener("click", () => {
        const text = pre.querySelector("code")?.textContent ?? pre.textContent ?? "";
        void navigator.clipboard?.writeText(text).then(() => {
          toast({ title: "已复制代码", variant: "success" });
        });
      });
      pre.appendChild(btn);
    }
  }, [post.bodyHtml, toast]);

  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState(REPORT_REASONS[0]);
  const [reportDetail, setReportDetail] = useState("");
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [reportFailure, setReportFailure] = useState<string | null>(null);

  const isArticle = variant === "article";
  const isDeleted = post.state === "deleted";
  const isHidden = post.state === "hidden";
  const interactive = !isDeleted && !isHidden;
  /** 用 handle 比较而不是 id：楼层响应的 author 不带 id，判断「是不是自己」够用 */
  const canReport = Boolean(user) && user?.handle !== post.author.handle;

  function reportError(error: unknown) {
    setActionError(error instanceof ApiError ? error.message : "网络请求失败，请重试");
  }

  /** 举报失败信息显示在弹窗内：弹窗盖着页面，写在后面等于没写 */
  function submitReport() {
    setReportFailure(null);
    createReport.mutate(
      {
        postId: post.id,
        reason: reportReason,
        detail: reportDetail.trim() === "" ? undefined : reportDetail.trim(),
      },
      {
        onSuccess: () => {
          setReporting(false);
          setReportNotice("已提交举报，维护者会处理");
        },
        onError: (error) =>
          setReportFailure(error instanceof ApiError ? error.message : "网络请求失败，请重试"),
      },
    );
  }

  return (
    <article
      id={`floor-${post.floor}`}
      className={
        isArticle
          ? undefined
          : isBest
            ? "rounded-md border border-success bg-success-subtle px-4 py-3"
            : "rounded-md border border-border bg-card px-4 py-3"
      }
    >
      <div className={isArticle ? undefined : "flex items-start gap-3"}>
        {isArticle ? null : (
          <ProfileLink
            handle={post.author.handle}
            label={post.author.displayName}
            className="mt-0.5 shrink-0"
          >
            <Avatar
              name={post.author.displayName}
              src={post.author.avatarUrl ?? undefined}
              size="sm"
              tone={post.isThreadAuthor ? "primary" : "neutral"}
            />
          </ProfileLink>
        )}

        <div className={isArticle ? "min-w-0" : "min-w-0 flex-1"}>
          {isArticle ? null : (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <a href={`/u/${post.author.handle}`} className="text-sm font-medium hover:underline">
              {post.author.displayName}
            </a>
            <span className="font-mono text-2xs text-subtle-foreground">
              @{post.author.handle}
            </span>
            {post.isThreadAuthor ? (
              <Badge variant="primary" size="sm">
                楼主
              </Badge>
            ) : null}
            {post.author.role !== "member" ? (
              <Badge variant="outline" size="sm">
                {ROLE_LABELS[post.author.role] ?? post.author.role}
              </Badge>
            ) : null}
            <span className="font-mono text-2xs text-subtle-foreground">
              第 {post.floor} 楼
            </span>
            <RelativeTime
              value={post.createdAt}
              locale="zh-CN"
              className="font-mono text-2xs text-subtle-foreground"
            />
            {post.editCount > 0 && post.editedAt ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-auto px-1 py-0 font-mono text-2xs text-subtle-foreground"
                    onClick={() => setRevisionsOpen(true)}
                  >
                    <Pencil className="size-3" />
                    已编辑 {post.editCount} 次
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  最后编辑于 <RelativeTime value={post.editedAt} locale="zh-CN" />（点击查看历史）
                </TooltipContent>
              </Tooltip>
            ) : null}
            {isBest ? (
              <Badge variant="success" size="sm" dot>
                <CheckCircle2 />
                最佳答案
              </Badge>
            ) : null}
          </div>
          )}

          {post.replyTo ? (
            // 楼中回复：左边线标记，跟正文段落区分开；点了滚到被回复那一层
            <Button
              variant="ghost"
              size="xs"
              className="mt-2 rounded-none border-0 border-l-2 border-border-strong pl-2 font-mono text-2xs text-muted-foreground"
              onClick={() => {
                const target = document.getElementById(`floor-${post.replyTo?.floor}`);
                if (!target) return;
                // JS 平滑滚动不受 CSS 的 scroll-behavior 约束，减动效要在这里自己判
                const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                target.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
              }}
            >
              <CornerDownRight className="size-3" />
              回复 {post.replyTo.handle} 的第 {post.replyTo.floor} 楼
            </Button>
          ) : null}

          {post.quote ? <QuoteBlock quote={post.quote} /> : null}

          {actionError ? (
            <p className="mt-2 text-xs text-destructive">{actionError}</p>
          ) : null}

          {reportNotice ? (
            <p className="mt-2 text-xs text-success-strong">{reportNotice}</p>
          ) : null}

          {isDeleted ? (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
              <Badge variant="neutral" size="sm">
                已删除
              </Badge>
              该楼层已被作者删除
            </p>
          ) : isHidden ? (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
              <Badge variant="neutral" size="sm">
                已隐藏
              </Badge>
              该楼层已被版主隐藏
            </p>
          ) : post.authorBlocked && !showBlocked ? (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
              <Badge variant="neutral" size="sm">
                已屏蔽
              </Badge>
              <Button variant="ghost" size="xs" onClick={() => setShowBlocked(true)}>
                显示内容
              </Button>
            </p>
          ) : (
            <div
              ref={proseRef}
              className={isArticle ? "fds-prose mt-4" : "fds-prose mt-2"}
              onMouseUp={captureSelection}
              onKeyUp={captureSelection}
              onClick={(event) => {
                const target = event.target as HTMLElement | null;
                if (target?.tagName === "IMG" && proseRef.current) {
                  const images = [...proseRef.current.querySelectorAll("img")]
                    .map((img) => img.getAttribute("src"))
                    .filter((src): src is string => Boolean(src));
                  const src = (target as HTMLImageElement).getAttribute("src");
                  if (src) setLightbox({ images, index: Math.max(0, images.indexOf(src)) });
                }
              }}
              // 服务端已 sanitize，此处不再二次处理。
              dangerouslySetInnerHTML={{ __html: post.bodyHtml }}
            />
          )}

          <PostRewardList rewards={post.rewards} />

          {interactive ? (
            <div className="mt-2 flex items-center gap-1">
              <Reaction
                icon={<Sparkles />}
                count={post.reaction.count}
                pressed={post.reaction.mine}
                // 未登录先提示登录：点一下什么都没发生比弹一个错误更让人困惑
                onPressedChange={(next) => {
                  if (!user) {
                    setActionError("登录后才能点赞");
                    return;
                  }
                  toggleReaction.mutate({ postId: post.id, pressed: next });
                }}
                size="xs"
                // 与相邻「回复」按钮的 14px 图标对齐；xs 档默认是 12px
                className="[&_svg]:size-3.5"
              />

              <Button
                variant="ghost"
                size="xs"
                onClick={() =>
                  onReply?.({
                    id: post.id,
                    floor: post.floor,
                    handle: post.author.handle,
                  })
                }
              >
                <CornerDownRight />
                回复
              </Button>

              {selection && onQuote ? (
                <Button
                  variant="ghost"
                  size="xs"
                  // 按下时选区还在；等到 click 时浏览器可能已经把选区清掉
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onQuote({ id: post.id, floor: post.floor, handle: post.author.handle }, selection);
                    setSelection("");
                  }}
                >
                  <Quote />
                  引用选中
                </Button>
              ) : null}

              {/* 打赏只对登录了的、别人写的楼层出现，打赏自己没有意义 */}
              {user && config?.rewardEnabled && user.handle !== post.author.handle ? (
                <Button variant="ghost" size="xs" onClick={() => setRewarding(true)}>
                  <Coins />
                  打赏
                </Button>
              ) : null}

              {canMarkSolved ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={isBest ? "取消采纳" : "采纳为最佳答案"}
                      disabled={markSolved.isPending}
                      onClick={() =>
                        markSolved.mutate(
                          { postId: isBest ? null : post.id },
                          { onError: reportError },
                        )
                      }
                    >
                      <CheckCircle2 />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{isBest ? "取消采纳" : "采纳为最佳答案"}</TooltipContent>
                </Tooltip>
              ) : null}

              {post.canEdit || post.canDelete || canReport ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-xs" aria-label="更多操作">
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {post.canEdit ? (
                      <DropdownMenuItem
                        onSelect={() => {
                          setDraft(post.bodyMd);
                          setEditing(true);
                        }}
                      >
                        <Pencil />
                        编辑
                      </DropdownMenuItem>
                    ) : null}
                    {post.canDelete ? (
                      <DropdownMenuItem onSelect={() => setConfirmingDelete(true)}>
                        <Trash2 />
                        删除
                      </DropdownMenuItem>
                    ) : null}
                    {canReport ? (
                      <DropdownMenuItem
                        onSelect={() => {
                          setReportReason(REPORT_REASONS[0]);
                          setReportDetail("");
                          setReporting(true);
                        }}
                      >
                        <Flag />
                        举报
                      </DropdownMenuItem>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <RewardDialog
        postId={post.id}
        handle={post.author.handle}
        open={rewarding}
        onOpenChange={setRewarding}
      />

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑第 {post.floor} 楼</DialogTitle>
          </DialogHeader>
          <MarkdownEditor
            rows={12}
            value={draft}
            onValueChange={setDraft}
            ariaLabel="编辑楼层正文"
          />
          <DialogFooter>
            <Button variant="secondary" onClick={() => setEditing(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={updatePost.isPending}
              onClick={() =>
                updatePost.mutate(
                  { postId: post.id, bodyMd: draft },
                  {
                    onSuccess: () => setEditing(false),
                    onError: reportError,
                  },
                )
              }
            >
              {updatePost.isPending ? <Spinner className="size-4" /> : null}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={reporting}
        onOpenChange={(open) => {
          setReporting(open);
          if (!open) setReportFailure(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>举报第 {post.floor} 楼</DialogTitle>
          </DialogHeader>

          {reportFailure ? (
            <Banner variant="destructive" title="没能提交" className="mt-3">
              {reportFailure}
            </Banner>
          ) : null}

          <div className="mt-3">
            <Segmented value={reportReason} onValueChange={setReportReason}>
              {REPORT_REASONS.map((reason) => (
                <SegmentedItem key={reason} value={reason} disabled={createReport.isPending}>
                  {reason}
                </SegmentedItem>
              ))}
            </Segmented>
          </div>

          <Field className="mt-3">
            <FieldLabel>补充说明</FieldLabel>
            <Textarea
              rows={4}
              value={reportDetail}
              onInput={(event) => setReportDetail((event.target as HTMLTextAreaElement).value)}
            />
          </Field>

          <DialogFooter>
            <Button variant="secondary" onClick={() => setReporting(false)}>
              取消
            </Button>
            <Button variant="primary" disabled={createReport.isPending} onClick={submitReport}>
              {createReport.isPending ? <Spinner className="size-4" /> : null}
              提交举报
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        title={`删除第 ${post.floor} 楼？`}
        description="删除后楼层号不会重排，这一层会显示成「已被作者删除」。"
        confirmLabel="删除"
        tone="destructive"
        loading={deletePost.isPending}
        onConfirm={() =>
          deletePost.mutate(
            { postId: post.id },
            {
              onSuccess: () => setConfirmingDelete(false),
              onError: reportError,
            },
          )
        }
      />

      <Dialog open={Boolean(lightboxSrc)} onOpenChange={(open) => { if (!open) setLightbox(null); }}>
        <DialogContent
          className="max-w-4xl"
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") stepLightbox(1);
            if (event.key === "ArrowLeft") stepLightbox(-1);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              图片预览
              {lightbox && lightbox.images.length > 1
                ? ` ${lightbox.index + 1} / ${lightbox.images.length}`
                : ""}
            </DialogTitle>
          </DialogHeader>
          {lightboxSrc ? (
            <div className="flex items-center justify-center gap-2 overflow-auto py-2">
              {lightbox && lightbox.images.length > 1 ? (
                <Button variant="ghost" size="icon" aria-label="上一张" onClick={() => stepLightbox(-1)}>
                  <ChevronLeft />
                </Button>
              ) : null}
              <img src={lightboxSrc} alt="图片预览" className="max-h-screen min-w-0 object-contain" />
              {lightbox && lightbox.images.length > 1 ? (
                <Button variant="ghost" size="icon" aria-label="下一张" onClick={() => stepLightbox(1)}>
                  <ChevronRight />
                </Button>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={revisionsOpen} onOpenChange={setRevisionsOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>第 {post.floor} 楼编辑历史</DialogTitle>
          </DialogHeader>
          <div className="max-h-96 space-y-3 overflow-y-auto py-2">
            {revisionsQuery.isPending ? (
              <Spinner className="size-4" />
            ) : (revisionsQuery.data?.revisions ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">暂无历史记录</p>
            ) : (
              (revisionsQuery.data?.revisions ?? []).map((rev) => (
                <div key={rev.id} className="rounded-md border border-border bg-surface-muted p-3">
                  <div className="mb-2 flex items-center gap-2 text-2xs text-subtle-foreground">
                    <span className="font-mono">@{rev.editor.handle}</span>
                    <RelativeTime value={rev.createdAt} locale="zh-CN" />
                  </div>
                  <div
                    className="fds-prose text-sm"
                    dangerouslySetInnerHTML={{ __html: rev.bodyHtml }}
                  />
                </div>
              ))
            )}
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setRevisionsOpen(false)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </article>
  );
}
