import { useEffect, useState } from "react";
import { Banner, Button, Spinner } from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { ApiError } from "@/lib/api";
import { useDraft } from "@/lib/use-draft";
import { useSession } from "@/features/auth/session";
import { useCreatePost } from "@/features/posts/mutations";
import { MarkdownEditor } from "@/features/markdown/markdown-editor";
import type { PostReference } from "@/lib/types";

/** 回复框用 Markdown 编辑器：正文以 Markdown 原文提交，HTML 由服务端渲染 */

export interface ReplyBoxProps {
  threadId: string;
  /** 正在回复某一层时传入，普通回复为 null。 */
  replyTo?: PostReference | null;
  onCancelReply?: () => void;
  /** 从楼层里选中后要引用的文字；接住后追加到草稿并回调清空 */
  quoteText?: string | null;
  onQuoteConsumed?: () => void;
}

export function ReplyBox({
  threadId,
  replyTo = null,
  onCancelReply,
  quoteText = null,
  onQuoteConsumed,
}: ReplyBoxProps) {
  const { user, isPending } = useSession();
  const { route } = useLocation();
  const createPost = useCreatePost(threadId);

  const [draft, setDraft, clearDraft] = useDraft(`reply:${threadId}`);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!quoteText) return;
    const quoted = quoteText
      .trim()
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n");
    setDraft((draft.trim() ? draft.trimEnd() + "\n\n" : "") + quoted + "\n\n");
    onQuoteConsumed?.();
    // 只在新引用到来时执行；draft 变化不应再次追加
  }, [quoteText]);

  if (isPending) return null;

  if (!user) {
    return (
      <Banner
        variant="info"
        title="登录后才能回复"
        action={
          <Button variant="primary" size="sm" onClick={() => route("/login")}>
            去登录
          </Button>
        }
      />
    );
  }

  const canSubmit = draft.trim().length >= 2 && !createPost.isPending;

  function submit() {
    setError(null);
    createPost.mutate(
      {
        bodyMd: draft,
        replyToId: replyTo?.id ?? null,
      },
      {
        onSuccess: () => {
          setDraft("");
          clearDraft();
          onCancelReply?.();
        },
        onError: (mutationError) => {
          setError(
            mutationError instanceof ApiError
              ? mutationError.message
              : "网络请求失败，请检查连接后重试",
          );
        },
      },
    );
  }

  return (
    <div data-reply-box className="rounded-md border border-border bg-card px-4 py-3">
      <div className="flex items-center gap-2">
        <p className="text-sm font-medium">
          {replyTo ? `回复 ${replyTo.handle} 的第 ${replyTo.floor} 楼` : "回复这个话题"}
        </p>
        {replyTo && onCancelReply ? (
          <Button variant="ghost" size="xs" className="ml-auto" onClick={onCancelReply}>
            取消
          </Button>
        ) : null}
      </div>

      {error ? (
        <Banner variant="destructive" title="没能发布" className="mt-2">
          {error}
        </Banner>
      ) : null}

      <MarkdownEditor
        className="mt-2"
        rows={6}
        value={draft}
        onValueChange={setDraft}
        onSubmitShortcut={() => {
          if (canSubmit) submit();
        }}
        ariaLabel="回复正文"
        placeholder="写下你的回复，支持 Markdown"
      />

      <div className="mt-2 flex items-center gap-2">
        <span className="font-mono text-2xs text-subtle-foreground">{draft.length} 字</span>
        <Button
          variant="primary"
          size="sm"
          className="ml-auto"
          disabled={!canSubmit}
          onClick={submit}
        >
          {createPost.isPending ? <Spinner className="size-4" /> : null}
          发布回复
        </Button>
      </div>
    </div>
  );
}
