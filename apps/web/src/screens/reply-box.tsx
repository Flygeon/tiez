import { useState } from "react";
import { Banner, Button, Spinner, Textarea } from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { ApiError } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import { useCreatePost } from "@/features/posts/mutations";
import type { PostReference } from "@/lib/types";

/**
 * 快速回复框。
 *
 * 用 Textarea 而不是 RichTextEditor：回复框在页面底部，而编辑器有
 * 26rem 的最小高度 —— 一个回复框占掉半屏，会让「下面是别的回复」
 * 这件事完全看不见。富文本留给发主题的正式写作场景。
 *
 * 纯文本提交前转成最简 HTML（换行变段落）。转换只发生在提交这一刻，
 * 不做双向绑定：让用户看不见的 <p> 标签跟着他打字变化，光标会跳。
 */

function textToHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`)
    .join("");
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export interface ReplyBoxProps {
  threadId: string;
  /** 正在回复某一层时传入，普通回复为 null。 */
  replyTo?: PostReference | null;
  onCancelReply?: () => void;
}

export function ReplyBox({ threadId, replyTo = null, onCancelReply }: ReplyBoxProps) {
  const { user, isPending } = useSession();
  const { route } = useLocation();
  const createPost = useCreatePost(threadId);

  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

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
        bodyHtml: textToHtml(draft),
        replyToId: replyTo?.id ?? null,
      },
      {
        onSuccess: () => {
          setDraft("");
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
    <div className="rounded-md border border-border bg-card px-4 py-3">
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

      <Textarea
        className="mt-2"
        rows={4}
        value={draft}
        placeholder="写下你的回复"
        onInput={(event) => setDraft((event.target as HTMLTextAreaElement).value)}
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
