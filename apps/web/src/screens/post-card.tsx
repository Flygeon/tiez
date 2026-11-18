import { useState } from "react";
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
} from "@flygeon/design-system";
import {
  CheckCircle2,
  Coins,
  CornerDownRight,
  Ellipsis,
  Flag,
  Pencil,
  Sparkles,
  Trash2,
} from "lucide-react";
import { ApiError } from "@/lib/api";
import {
  useCreateReport,
  useDeletePost,
  useMarkSolved,
  useToggleReaction,
  useUpdatePost,
} from "@/features/posts/mutations";
import { useSession } from "@/features/auth/session";
import { usePublicConfig } from "@/features/search/queries";
import type { Post, PostReference } from "@/lib/types";
import { QuoteBlock } from "./quote-block";
import { PostRewardList, RewardDialog } from "./reward-dialog";

/**
 * 一个楼层。
 *
 * 正文是服务端 sanitize 过的 HTML，用 dangerouslySetInnerHTML 渲染 ——
 * 这是唯一合理的做法：内容安全在服务端做完，前端再做一次「净化」
 * 只会把已经合法的富文本弄坏，而且两边规则不一致时问题极难查。
 * .fds-prose 是设计系统里专为正文准备的排版类（fds.css 的 @layer components）。
 *
 * 「能不能改 / 能不能删 / 能不能采纳」全部由服务端在响应里给，
 * 前端不重算一遍规则 —— 重算就是第二份会漂移的判断。
 */

/**
 * 举报理由的固定词表，与服务端 `REPORT_REASONS`（moderation/service.ts）
 * 一一对应。服务端会拒收表外的值，所以两边必须同时改。
 */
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
}

export function PostCard({
  post,
  threadId,
  isBest = false,
  canMarkSolved = false,
  onReply,
}: PostCardProps) {
  const { user } = useSession();
  const toggleReaction = useToggleReaction(threadId);
  const updatePost = useUpdatePost(threadId);
  const deletePost = useDeletePost(threadId);
  const markSolved = useMarkSolved(threadId);
  const createReport = useCreateReport();

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.bodyHtml);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [rewarding, setRewarding] = useState(false);
  const { data: config } = usePublicConfig();

  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState(REPORT_REASONS[0]);
  const [reportDetail, setReportDetail] = useState("");
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [reportFailure, setReportFailure] = useState<string | null>(null);

  const isDeleted = post.state === "deleted";
  const isHidden = post.state === "hidden";
  const interactive = !isDeleted && !isHidden;
  /**
   * 能不能举报：登录了，且不是自己写的。
   * 用 handle 比较而不是 id：楼层响应里的 author 只带 handle 与展示信息，
   * 不额外吐 id —— 前端不该为了一个「藏起按钮」的判断多要一个字段。
   */
  const canReport = Boolean(user) && user?.handle !== post.author.handle;

  function reportError(error: unknown) {
    setActionError(error instanceof ApiError ? error.message : "网络请求失败，请重试");
  }

  /**
   * 提交举报。
   *
   * 失败信息显示在弹窗里（`reportError`）而不是页面上：弹窗盖着页面，
   * 把「你已经举报过了」写在弹窗后面等于没写。重复举报是 409，
   * 这个提示会原样透出来。
   */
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
        isBest
          ? "rounded-md border border-success bg-success-subtle px-4 py-3"
          : "rounded-md border border-border bg-card px-4 py-3"
      }
    >
      <div className="flex items-start gap-3">
        <Avatar
          name={post.author.displayName}
          src={post.author.avatarUrl ?? undefined}
          size="sm"
          tone={post.isThreadAuthor ? "primary" : "neutral"}
          className="mt-0.5 shrink-0"
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium">{post.author.displayName}</span>
            <span className="font-mono text-2xs text-subtle-foreground">
              @{post.author.handle}
            </span>
            {post.author.title ? (
              <Badge variant="outline" size="sm">
                {post.author.title}
              </Badge>
            ) : null}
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
                  <span className="inline-flex items-center gap-1 font-mono text-2xs text-subtle-foreground">
                    <Pencil className="size-3" />
                    已编辑 {post.editCount} 次
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  最后编辑于 <RelativeTime value={post.editedAt} locale="zh-CN" />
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

          {post.replyTo ? (
            <p className="mt-1 inline-flex items-center gap-1 font-mono text-2xs text-muted-foreground">
              <CornerDownRight className="size-3" />
              回复 {post.replyTo.handle} 的第 {post.replyTo.floor} 楼
            </p>
          ) : null}

          {post.quote ? <QuoteBlock quote={post.quote} /> : null}

          {actionError ? (
            <p className="mt-2 text-xs text-destructive">{actionError}</p>
          ) : null}

          {reportNotice ? (
            <p className="mt-2 text-xs text-success-strong">{reportNotice}</p>
          ) : null}

          {isDeleted ? (
            <p className="mt-2 text-sm italic text-muted-foreground">该楼层已被作者删除</p>
          ) : isHidden ? (
            <p className="mt-2 text-sm italic text-muted-foreground">该楼层已被版主隐藏</p>
          ) : (
            <div
              className="fds-prose mt-2"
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
                // 未登录时不发请求，直接引导去登录 —— 点一下什么都没发生
                // 比弹一个错误更让人困惑。
                onPressedChange={(next) => {
                  if (!user) {
                    setActionError("登录后才能点赞");
                    return;
                  }
                  toggleReaction.mutate({ postId: post.id, pressed: next });
                }}
                size="xs"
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

              {/*
                打赏只对登录了的、别人写的楼层出现：
                打赏自己要先扣自己再打给自己，那个动作在任何站上都没有意义。
              */}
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
                          setDraft(post.bodyHtml);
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
          {/*
            编辑用 Textarea 而不是 RichTextEditor：编辑器是受控实例，
            把它塞进 Dialog 需要处理挂载时机、内容初始化和销毁。
            这一版的编辑是「改错字」级别，纯文本足够；
            要保留富文本标记时，正文里的 HTML 会原样留在草稿里。
          */}
          <Textarea
            rows={10}
            value={draft}
            className="font-mono text-xs"
            onInput={(event) => setDraft((event.target as HTMLTextAreaElement).value)}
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
                  { postId: post.id, bodyHtml: draft },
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
    </article>
  );
}
