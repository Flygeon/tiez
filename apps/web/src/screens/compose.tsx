import { useCallback, useState } from "react";
import {
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  FieldError,
  FieldLabel,
  Input,
  RichTextEditor,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { useMutation, useQueryClient } from "@tanstack/preact-query";
import { X } from "lucide-react";
import { apiSend, apiUpload, ApiError } from "@/lib/api";
import { useBoards } from "@/features/threads/queries";
import { useSession } from "@/features/auth/session";
import type {
  CreatedThreadResponse,
  PollVisibility,
  ThreadKind,
  UploadedImage,
} from "@/lib/types";

/**
 * 发新帖。
 *
 * 正文用设计系统的 RichTextEditor —— 它内部已经渲染了工具栏，
 * 外面不能再套一个 EditorToolbar（那个组件的 editor 参数是必填的，
 * 只有编辑器实例自己知道该传给谁）。
 *
 * 标签输入是「一个输入框 + 回车成块」，不是逗号分隔的一行文本：
 * 后者需要用户记住分隔符，而且中文输入法里打逗号可能变成全角。
 */

const MAX_TAGS = 4;

/** 投票选项的上下限与后端 schema 一致（2..10，单项 60 字）。 */
const MIN_POLL_OPTIONS = 2;
const MAX_POLL_OPTIONS = 10;

const KIND_LABELS: Record<ThreadKind, string> = {
  discussion: "讨论",
  question: "提问",
  announcement: "公告",
  poll: "投票",
};

/** 投票结果的可见范围，与后端 POLL_VISIBILITIES 一一对应。 */
const POLL_VISIBILITY_LABELS: Record<PollVisibility, string> = {
  public: "公开",
  after_vote: "投票后可见",
  author_only: "仅发帖人可见",
};

const SUGGESTED_TAGS = [
  "状态管理",
  "数据库",
  "设计系统",
  "工具链",
  "性能",
  "重构",
  "类型系统",
  "部署",
];

export function ComposeScreen() {
  const { user, isPending } = useSession();
  const { route } = useLocation();
  const queryClient = useQueryClient();
  const boards = useBoards();

  const [boardId, setBoardId] = useState("");
  const [kind, setKind] = useState<ThreadKind>("discussion");
  const [pollOptions, setPollOptions] = useState<string[]>(["", ""]);
  const [pollVisibility, setPollVisibility] = useState<PollVisibility>("public");
  const [title, setTitle] = useState("");
  const [bodyHtml, setBodyHtml] = useState("");
  const [tagDraft, setTagDraft] = useState("");
  const [tags, setTags] = useState<string[]>([]);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  /**
   * 必须是稳定引用。
   *
   * RichTextEditor 的 onReady 放在 useEffect([editor, onReady]) 里，
   * 内联箭头函数每次渲染都是新值 → effect 每次都重跑 →
   * 每渲染一次就多注册一个 update 监听器，打十个字就有十个回调。
   */
  const handleReady = useCallback((editor: { getHTML: () => string; on: (event: "update", cb: () => void) => void }) => {
    editor.on("update", () => {
      setBodyHtml(editor.getHTML());
    });
  }, []);

  const create = useMutation<CreatedThreadResponse, unknown, void>({
    mutationFn: () =>
      apiSend<CreatedThreadResponse>("POST", "/api/threads", {
        boardId,
        title,
        bodyHtml,
        tags,
        kind,
        // 只有投票帖才带选项：别的类型带上会被 schema 拒绝（而不是被静默忽略）。
        ...(kind === "poll"
          ? {
              pollOptions: pollOptions.map((option) => option.trim()).filter(Boolean),
              pollVisibility,
            }
          : {}),
      }),
    onSuccess: (created) => {
      // 新主题会改变列表、板块计数和这个板块的第一页。
      // 不 await —— 用户应该立刻看到自己刚发的帖子，而不是等失效跑完。
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
      route(`/t/${created.threadId}`);
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        if (error.fieldErrors.length > 0) {
          const next: Record<string, string> = {};
          for (const item of error.fieldErrors) next[item.field] = item.message;
          setFieldErrors(next);
          setFormError(null);
        } else {
          setFormError(error.message);
        }
      } else {
        setFormError("网络请求失败，请检查连接后重试");
      }
    },
  });

  /**
   * 插图。
   *
   * 上传成功后返回站内地址，编辑器自己把它插进正文。
   * 失败时把话写在表单错误里 —— 工具栏在编辑器内部，没地方显示服务端的原话。
   */
  const uploadImage = useCallback(async (file: File) => {
    try {
      const uploaded = await apiUpload<UploadedImage>("/api/uploads", file);
      setFormError(null);
      return uploaded.url;
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : "图片上传失败，请稍后重试");
      return null;
    }
  }, []);

  function addTag(raw: string) {
    const value = raw.trim();
    if (!value) return;
    if (tags.length >= MAX_TAGS) return;
    // 大小写不敏感去重：同一个标签写成 Design 与 design 是两行会很乱。
    if (tags.some((tag) => tag.toLowerCase() === value.toLowerCase())) return;
    setTags([...tags, value]);
    setTagDraft("");
  }

  if (isPending) {
    return (
      <div className="mx-auto flex w-full max-w-5xl items-center gap-2 px-4 md:px-6 py-16 text-sm text-muted-foreground">
        <Spinner className="size-4" />
        正在确认登录状态
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 md:px-6 py-16">
        <Banner
          variant="info"
          title="发帖需要先登录"
          action={
            <Button variant="primary" size="sm" onClick={() => route("/login")}>
              去登录
            </Button>
          }
        >
          登录之后你写的内容会署名，也只有你能编辑它
        </Banner>
      </div>
    );
  }

  const boardList = boards.data ?? [];

  return (
    <div className="mx-auto w-full max-w-5xl px-4 md:px-6 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">发新帖</h1>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>主题</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              setFieldErrors({});
              setFormError(null);
              create.mutate();
            }}
          >
            {formError ? (
              <Banner variant="destructive" title="没能发布">
                {formError}
              </Banner>
            ) : null}

            <Field>
              <FieldLabel htmlFor="boardId">板块</FieldLabel>
              <Select value={boardId} onValueChange={setBoardId}>
                <SelectTrigger id="boardId" aria-label="板块">
                  <SelectValue placeholder="选一个板块" />
                </SelectTrigger>
                <SelectContent>
                  {boardList.map((board) => (
                    <SelectItem key={board.id} value={board.id}>
                      {board.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {fieldErrors.boardId ? <FieldError>{fieldErrors.boardId}</FieldError> : null}
            </Field>

            <Field>
              <FieldLabel htmlFor="kind">类型</FieldLabel>
              <Select value={kind} onValueChange={(value) => setKind(value as ThreadKind)}>
                <SelectTrigger id="kind" aria-label="主题类型">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(KIND_LABELS) as ThreadKind[]).map((item) => (
                    <SelectItem key={item} value={item}>
                      {KIND_LABELS[item]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {fieldErrors.kind ? <FieldError>{fieldErrors.kind}</FieldError> : null}
            </Field>

            <Field>
              <FieldLabel htmlFor="title">标题</FieldLabel>
              <Input
                id="title"
                name="title"
                value={title}
                placeholder="一句话说清你要讨论什么"
                onInput={(event) => setTitle((event.target as HTMLInputElement).value)}
              />
              {fieldErrors.title ? <FieldError>{fieldErrors.title}</FieldError> : null}
            </Field>

            {kind === "poll" ? (
              <>
                <Field>
                  <FieldLabel htmlFor="pollVisibility">计票方式</FieldLabel>
                  <Select
                    value={pollVisibility}
                    onValueChange={(value) => setPollVisibility(value as PollVisibility)}
                  >
                    <SelectTrigger id="pollVisibility" aria-label="计票方式">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(POLL_VISIBILITY_LABELS) as PollVisibility[]).map((item) => (
                        <SelectItem key={item} value={item}>
                          {POLL_VISIBILITY_LABELS[item]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldErrors.pollVisibility ? (
                    <FieldError>{fieldErrors.pollVisibility}</FieldError>
                  ) : null}
                </Field>

                <Field>
                  <FieldLabel htmlFor="poll-option-0">投票选项</FieldLabel>
                  <div className="space-y-2">
                    {pollOptions.map((option, index) => (
                      <div key={index} className="flex items-center gap-2">
                        <Input
                          id={`poll-option-${index}`}
                          value={option}
                          maxLength={60}
                          onInput={(event) => {
                            const next = [...pollOptions];
                            next[index] = (event.target as HTMLInputElement).value;
                            setPollOptions(next);
                          }}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`删除选项 ${index + 1}`}
                          disabled={pollOptions.length <= MIN_POLL_OPTIONS}
                          onClick={() =>
                            setPollOptions(pollOptions.filter((_, item) => item !== index))
                          }
                        >
                          <X />
                        </Button>
                      </div>
                    ))}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pollOptions.length >= MAX_POLL_OPTIONS}
                    onClick={() => setPollOptions([...pollOptions, ""])}
                  >
                    添加选项
                  </Button>
                  {fieldErrors.pollOptions ? (
                    <FieldError>{fieldErrors.pollOptions}</FieldError>
                  ) : null}
                </Field>
              </>
            ) : null}

            <Field>
              <FieldLabel htmlFor="tagInput">标签</FieldLabel>
              <div className="flex flex-wrap items-center gap-1">
                {tags.map((tag) => (
                  <Button
                    key={tag}
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setTags(tags.filter((item) => item !== tag))}
                  >
                    {tag}
                  </Button>
                ))}
              </div>
              <Input
                id="tagInput"
                name="tagInput"
                value={tagDraft}
                placeholder={tags.length >= MAX_TAGS ? "最多 4 个标签" : "输入后按回车添加"}
                disabled={tags.length >= MAX_TAGS}
                onInput={(event) => setTagDraft((event.target as HTMLInputElement).value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    // 不阻止的话回车会提交表单 —— 用户想加标签，结果帖子发了一半。
                    event.preventDefault();
                    addTag(tagDraft);
                  }
                }}
              />
              <div className="mt-1 flex flex-wrap items-center gap-1">
                {SUGGESTED_TAGS.filter(
                  (tag) => !tags.some((item) => item.toLowerCase() === tag.toLowerCase()),
                )
                  .slice(0, 5)
                  .map((tag) => (
                    <Button
                      key={tag}
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => addTag(tag)}
                    >
                      {tag}
                    </Button>
                  ))}
              </div>
            </Field>

            <Field>
              <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                正文
              </span>
              <RichTextEditor
                placeholder="把背景、你试过什么、卡在哪里写清楚"
                ariaLabel="正文"
                content={bodyHtml}
                className="mt-1"
                onReady={handleReady}
                onImageUpload={uploadImage}
              />
              {fieldErrors.bodyHtml ? <FieldError>{fieldErrors.bodyHtml}</FieldError> : null}
            </Field>

            {/*
              操作条吸底：编辑器固定 26rem 高，加上标题、板块、标签之后整张表单
              会超出视口 100 多像素，发布按钮落到可视区外。滚动才能点到「发布」
              是很常见的挫败点，而这一屏唯一必须点到的就是它。
            */}
            <div className="sticky bottom-0 -mx-4 flex items-center gap-2 border-t border-border bg-card px-4 py-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => route("/")}
              >
                取消
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                className="ml-auto"
                disabled={create.isPending || bodyHtml.trim().length === 0}
              >
                {create.isPending ? <Spinner className="size-4" /> : null}
                发布
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
