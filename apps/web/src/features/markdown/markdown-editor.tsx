/** Markdown 编辑器：工具栏只负责往 Textarea 里插语法，预览交给服务端渲染后回填 HTML。 */

import { useId, useRef, useState } from "react";
import {
  Button,
  Input,
  MentionSuggestionItem,
  MentionSuggestionList,
  Segmented,
  SegmentedItem,
  Spinner,
  Textarea,
} from "@flygeon/design-system";
import {
  Bold,
  Code,
  Code2,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  Quote,
} from "lucide-react";
import { useMutation, useQuery } from "@tanstack/preact-query";
import { apiGet, apiSend } from "@/lib/api";

interface PreviewResult {
  html: string;
  text: string;
}

export interface MarkdownEditorProps {
  value: string;
  onValueChange: (next: string) => void;
  id?: string;
  name?: string;
  rows?: number;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
  /** 传了这个回调才会出现插图按钮：上传成功返回图片地址 */
  uploadImage?: (file: File) => Promise<string | null>;
  /** Ctrl/Cmd + Enter 提交回调 */
  onSubmitShortcut?: () => void;
}

export function MarkdownEditor({
  value,
  onValueChange,
  id,
  name,
  rows,
  ariaLabel,
  placeholder,
  className,
  uploadImage,
  onSubmitShortcut,
}: MarkdownEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputId = useId();
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [uploading, setUploading] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<{ query: string; start: number; end: number } | null>(null);

  const preview = useMutation<PreviewResult, unknown, string>({
    mutationFn: (markdown) =>
      apiSend<PreviewResult>("POST", "/api/markdown/preview", { markdown }),
  });

  const mentionSuggest = useQuery<{
    users: Array<{ handle: string; displayName: string; avatarUrl: string | null }>;
  }>({
    queryKey: ["user-suggest", mentionQuery?.query ?? ""],
    queryFn: () => apiGet(`/api/users/suggest?q=${encodeURIComponent(mentionQuery?.query ?? "")}`),
    enabled: Boolean(mentionQuery && mentionQuery.query.length > 0),
    staleTime: 15_000,
  });

  /** 有选区就包住选中文字，没有就插入占位词并选中它，接着敲字会直接覆盖 */
  function wrap(prefix: string, suffix: string, placeholderText: string) {
    const node = textareaRef.current;
    const start = node?.selectionStart ?? value.length;
    const end = node?.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || placeholderText;
    const next = value.slice(0, start) + prefix + selected + suffix + value.slice(end);
    onValueChange(next);
    // 等 React 把新值写进 DOM 再设选区，否则会被立刻覆盖回旧位置
    requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (!target) return;
      target.focus();
      target.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    });
  }

  /** 行级前缀（引用、列表）：选中几行就在这几行的行首各加一次 */
  function prefixLines(prefix: string) {
    const node = textareaRef.current;
    const start = node?.selectionStart ?? value.length;
    const end = node?.selectionEnd ?? value.length;
    const head = value.lastIndexOf("\n", start - 1) + 1;
    const found = value.indexOf("\n", end);
    const tail = found === -1 ? value.length : found;
    const block = value.slice(head, tail);
    const lined = block
      .split("\n")
      .map((line) => (line.startsWith(prefix) ? line : prefix + line))
      .join("\n");
    const next = value.slice(0, head) + lined + value.slice(tail);
    onValueChange(next);
    const growth = next.length - value.length;
    requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (!target) return;
      target.focus();
      target.setSelectionRange(head, tail + growth);
    });
  }

  /** 代码块围栏单独占行，围栏里的内容默认选中，方便直接替换 */
  function insertCodeFence() {
    const node = textareaRef.current;
    const start = node?.selectionStart ?? value.length;
    const end = node?.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || "代码";
    const lead = start > 0 && value[start - 1] !== "\n" ? "\n" : "";
    const fenced = lead + "\u0060\u0060\u0060\n" + selected + "\n\u0060\u0060\u0060\n";
    const next = value.slice(0, start) + fenced + value.slice(end);
    onValueChange(next);
    const openLength = lead.length + 4;
    requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (!target) return;
      target.focus();
      target.setSelectionRange(start + openLength, start + openLength + selected.length);
    });
  }

  async function handleImageFile(file: File | null | undefined) {
    if (!file || !uploadImage) return;
    setUploading(true);
    try {
      const url = await uploadImage(file);
      if (url) wrap("![图片](", ")", url);
    } finally {
      setUploading(false);
    }
  }

  async function pickImage(event: { target: HTMLInputElement }) {
    const file = event.target.files?.[0];
    event.target.value = "";
    await handleImageFile(file);
  }

  function detectMention(text: string, caret: number) {
    const before = text.slice(0, caret);
    const match = /(?:^|\s)@([a-zA-Z0-9_-]{1,24})$/.exec(before);
    if (!match) {
      setMentionQuery(null);
      return;
    }
    const query = match[1] ?? "";
    const start = caret - query.length - 1;
    setMentionQuery({ query, start, end: caret });
  }

  function insertMention(handle: string) {
    if (!mentionQuery) return;
    const inserted = `@${handle} `;
    const next = value.slice(0, mentionQuery.start) + inserted + value.slice(mentionQuery.end);
    onValueChange(next);
    const pos = mentionQuery.start + inserted.length;
    setMentionQuery(null);
    requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (!target) return;
      target.focus();
      target.setSelectionRange(pos, pos);
    });
  }

  function changeMode(next: string) {
    const value2 = next === "preview" ? "preview" : "edit";
    setMode(value2);
    if (value2 === "preview") preview.mutate(value);
  }

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-1 rounded-t-md border border-border bg-surface-muted px-1 py-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="加粗"
          onClick={() => wrap("**", "**", "粗体")}
        >
          <Bold className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="斜体"
          onClick={() => wrap("*", "*", "斜体")}
        >
          <Italic className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="行内代码"
          onClick={() => wrap("\u0060", "\u0060", "代码")}
        >
          <Code className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="链接"
          onClick={() => wrap("[", "](https://)", "链接文字")}
        >
          <Link2 className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="引用"
          onClick={() => prefixLines("> ")}
        >
          <Quote className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="列表"
          onClick={() => prefixLines("- ")}
        >
          <List className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="代码块"
          onClick={insertCodeFence}
        >
          <Code2 className="size-3.5" />
        </Button>
        {uploadImage ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="插入图片"
            disabled={uploading}
            onClick={() => document.getElementById(fileInputId)?.click()}
          >
            <ImageIcon className="size-3.5" />
          </Button>
        ) : null}

        <Segmented className="ml-auto" value={mode} onValueChange={changeMode}>
          <SegmentedItem value="edit">编辑</SegmentedItem>
          <SegmentedItem value="preview">预览</SegmentedItem>
        </Segmented>
      </div>

      {mode === "edit" ? (
        <div className="relative">
          <Textarea
            ref={textareaRef}
            id={id}
            name={name}
            rows={rows}
            aria-label={ariaLabel}
            placeholder={placeholder}
            value={value}
            onInput={(event) => {
              const target = event.target as HTMLTextAreaElement;
              onValueChange(target.value);
              detectMention(target.value, target.selectionStart ?? target.value.length);
            }}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && onSubmitShortcut) {
                event.preventDefault();
                onSubmitShortcut();
                return;
              }
              if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") {
                event.preventDefault();
                wrap("**", "**", "粗体");
                return;
              }
              if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "i") {
                event.preventDefault();
                wrap("*", "*", "斜体");
                return;
              }
              if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
                event.preventDefault();
                wrap("[", "](https://)", "链接文字");
                return;
              }
              if (event.key === "Escape" && mentionQuery) {
                setMentionQuery(null);
              }
            }}
            onPaste={(event) => {
              if (!uploadImage) return;
              const items = event.clipboardData?.files;
              if (!items || items.length === 0) return;
              const image = [...items].find((file) => file.type.startsWith("image/"));
              if (!image) return;
              event.preventDefault();
              void handleImageFile(image);
            }}
            onDragOver={(event) => {
              if (uploadImage) event.preventDefault();
            }}
            onDrop={(event) => {
              if (!uploadImage) return;
              const file = [...(event.dataTransfer?.files ?? [])].find((item) =>
                item.type.startsWith("image/"),
              );
              if (!file) return;
              event.preventDefault();
              void handleImageFile(file);
            }}
            className="rounded-t-none border-t-0"
          />
          {mentionQuery && (mentionSuggest.data?.users ?? []).length > 0 ? (
            <div className="mt-1">
              <MentionSuggestionList>
                {(mentionSuggest.data?.users ?? []).map((item) => (
                  <MentionSuggestionItem
                    key={item.handle}
                    name={item.displayName}
                    handle={item.handle}
                    onClick={() => insertMention(item.handle)}
                  />
                ))}
              </MentionSuggestionList>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="min-h-20 w-full rounded-b-md border border-border bg-surface-raised px-3 py-2">
          {preview.isPending ? (
            <Spinner className="size-4" />
          ) : preview.isError ? (
            <p className="text-sm text-destructive">预览没能生成，稍后再试</p>
          ) : (
            <div
              className="fds-prose"
              dangerouslySetInnerHTML={{ __html: preview.data?.html ?? "" }}
            />
          )}
        </div>
      )}

      {uploadImage ? (
        <Input
          id={fileInputId}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={pickImage}
        />
      ) : null}
    </div>
  );
}
