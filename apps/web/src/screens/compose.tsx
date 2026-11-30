import { useCallback, useEffect, useRef, useState } from "react";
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
import { useDraft } from "@/lib/use-draft";
import { MarkdownEditor } from "@/features/markdown/markdown-editor";
import { useBoards, useTagSuggestions } from "@/features/threads/queries";
import { useSession } from "@/features/auth/session";
import type {
  CreatedThreadResponse,
  PollVisibility,
  ThreadKind,
  UploadedImage,
} from "@/lib/types";

const MAX_TAGS = 4;

/** 投票选项的上下限与后端 schema 一致（2..10，单项 60 字）。 */
const MIN_POLL_OPTIONS = 2;
const MAX_POLL_OPTIONS = 10;

const KIND_LABELS: Record<ThreadKind, string> = {
  discussion: "讨论",
  question: "提问",
  announcement: "公告",
  poll: "投票",
  lottery: "抽奖",
};

/** 投票结果的可见范围，与后端 POLL_VISIBILITIES 一一对应。 */
const POLL_VISIBILITY_LABELS: Record<PollVisibility, string> = {
  public: "公开",
  after_vote: "投票后可见",
  author_only: "仅发帖人可见",
};

export function ComposeScreen() {
  const { user, isPending } = useSession();
  const { route, query } = useLocation();
  const queryClient = useQueryClient();
  const boards = useBoards();

  const [boardId, setBoardId] = useState("");
  const [kind, setKind] = useState<ThreadKind>("discussion");
  const [pollOptions, setPollOptions] = useState<string[]>(["", ""]);
  const [pollVisibility, setPollVisibility] = useState<PollVisibility>("public");
  const [minTrustLevel, setMinTrustLevel] = useState(0);
  const [lotteryPrize, setLotteryPrize] = useState("");
  const [lotteryWinnerCount, setLotteryWinnerCount] = useState("1");
  const [title, setTitle, clearTitleDraft] = useDraft("compose:title");
  const [bodyMd, setBodyMd, clearBodyDraft] = useDraft("compose:body");
  const [tagDraft, setTagDraft] = useState("");
  const [tags, setTags] = useState<string[]>([]);

  /** 候选来自后端检索：输入什么就去找站点上已有的标签，点一下填进已选区。 */
  const tagSuggestions = useTagSuggestions(tagDraft);
  const tagMatches = (tagSuggestions.data ?? []).filter(
    (tag) => !tags.some((item) => item.toLowerCase() === tag.name.toLowerCase()),
  );

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  /** ?board= 只在板块列表到达后套用一次；对不上就让占位符提示，不默认选第一个 */
  const boardParam = typeof query?.board === "string" ? query.board : "";
  const boardParamApplied = useRef(false);
  useEffect(() => {
    if (boardParamApplied.current || !boardParam) return;
    const match = boards.data?.find((board) => board.slug === boardParam);
    if (!match) return;
    boardParamApplied.current = true;
    setBoardId(match.id);
  }, [boardParam, boards.data]);

  const create = useMutation<CreatedThreadResponse, unknown, void>({
    mutationFn: () =>
      apiSend<CreatedThreadResponse>("POST", "/api/threads", {
        boardId,
        title,
        bodyMd,
        tags,
        kind,
        minTrustLevel,
        // 只有投票帖才带选项：别的类型带上会被 schema 拒绝（而不是被静默忽略）。
        ...(kind === "poll"
          ? {
              pollOptions: pollOptions.map((option) => option.trim()).filter(Boolean),
              pollVisibility,
            }
          : {}),
        ...(kind === "lottery"
          ? {
              lotteryPrize: lotteryPrize.trim(),
              lotteryWinnerCount: Number(lotteryWinnerCount) || 1,
            }
          : {}),
      }),
    onSuccess: (created) => {
      clearTitleDraft();
      clearBodyDraft();
      // 不 await 失效：用户应该立刻看到自己刚发的帖子
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
      route(`/t/${created.threadNumber}`);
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

  /** 插图失败写进表单错误：工具栏在编辑器内部，没地方显示服务端的原话 */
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

            {kind === "lottery" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="lotteryPrize">奖品名称</FieldLabel>
                  <Input
                    id="lotteryPrize"
                    name="lotteryPrize"
                    value={lotteryPrize}
                    placeholder="例如：月卡 / 周边礼品"
                    onInput={(event) => setLotteryPrize((event.target as HTMLInputElement).value)}
                  />
                  {fieldErrors.lotteryPrize ? <FieldError>{fieldErrors.lotteryPrize}</FieldError> : null}
                </Field>
                <Field>
                  <FieldLabel htmlFor="lotteryWinnerCount">中奖人数</FieldLabel>
                  <Input
                    id="lotteryWinnerCount"
                    name="lotteryWinnerCount"
                    type="number"
                    value={lotteryWinnerCount}
                    onInput={(event) => setLotteryWinnerCount((event.target as HTMLInputElement).value)}
                  />
                </Field>
              </div>
            ) : null}

            {(user.trustLevel ?? 0) > 0 ? (
              <Field>
                <FieldLabel htmlFor="minTrustLevel">阅读门槛</FieldLabel>
                <Select
                  value={String(minTrustLevel)}
                  onValueChange={(value) => setMinTrustLevel(Number(value) || 0)}
                >
                  <SelectTrigger id="minTrustLevel" aria-label="阅读门槛">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">不限制</SelectItem>
                    {Array.from({ length: user.trustLevel }, (_, i) => i + 1).map((lv) => (
                      <SelectItem key={lv} value={String(lv)}>
                        信任等级 Lv {lv} 及以上
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : null}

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
              {tags.length < MAX_TAGS && tagMatches.length > 0 ? (
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {tagMatches.map((tag) => (
                    <Button
                      key={tag.slug}
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => addTag(tag.name)}
                    >
                      {tag.name}
                    </Button>
                  ))}
                </div>
              ) : null}
            </Field>

            <Field>
              <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                正文
              </span>
              <MarkdownEditor
                value={bodyMd}
                onValueChange={setBodyMd}
                rows={14}
                id="bodyMd"
                name="bodyMd"
                ariaLabel="正文"
                placeholder="把背景、你试过什么、卡在哪里写清楚；支持 Markdown"
                className="mt-1"
                uploadImage={uploadImage}
              />
              {fieldErrors.bodyMd ? <FieldError>{fieldErrors.bodyMd}</FieldError> : null}
            </Field>

            {/* 操作条吸底：表单会超出视口，发布按钮必须不用滚动就能点到 */}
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
                disabled={create.isPending || bodyMd.trim().length === 0}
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
