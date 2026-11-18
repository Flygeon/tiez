import {
  useRef,
  useState,
  type ChangeEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import type { Editor } from "@tiptap/react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Code,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Underline as UnderlineIcon,
  Undo2,
} from "lucide-react";
import { Button } from "../primitives/button";
import { Input } from "../primitives/input";
import { Popover, PopoverContent, PopoverTrigger } from "../feedback/popover";
import { Separator } from "../data-display/separator";
import { Toggle } from "../primitives/toggle";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../feedback/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../feedback/dropdown-menu";
import { cn } from "../../lib/utils";

function Tip({
  label,
  shortcut,
  children,
}: {
  label: string;
  shortcut?: string;
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>
        {label}
        {shortcut ? (
          <span className="ml-1.5 font-mono opacity-60">{shortcut}</span>
        ) : null}
      </TooltipContent>
    </Tooltip>
  );
}

function ToolbarToggle({
  icon,
  label,
  shortcut,
  pressed,
  onPressedChange,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  shortcut?: string;
  pressed: boolean;
  onPressedChange: () => void;
  disabled?: boolean;
}) {
  return (
    <Tip label={label} shortcut={shortcut}>
      <Toggle
        size="sm"
        pressed={pressed}
        onPressedChange={onPressedChange}
        disabled={disabled}
        aria-label={label}
        className="size-8 min-w-8 px-0"
      >
        {icon}
      </Toggle>
    </Tip>
  );
}

export function EditorToolbar({
  editor,
  onImageUpload,
}: {
  editor: Editor | null;
  /** 挑文件交给宿主上传，拿回地址后插入图片。不传就不显示插图按钮。 */
  onImageUpload?: (file: File) => Promise<string | null>;
}) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkHref, setLinkHref] = useState("");
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!editor) {
    return (
      <div className="flex h-11 items-center gap-2 border-b border-editor-toolbar-border bg-editor-toolbar-bg px-2">
        <div className="h-4 w-24 animate-pulse rounded bg-surface-muted" />
      </div>
    );
  }

  const applyLink = () => {
    const href = linkHref.trim();
    if (!href) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else {
      editor
        .chain()
        .focus()
        .extendMarkRange("link")
        .setLink({ href })
        .run();
    }
    setLinkOpen(false);
    setLinkHref("");
  };

  const pickImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // 先清空 value：不清的话，同一个文件第二次选中不会触发 change。
    event.target.value = "";
    if (!file || !onImageUpload) return;

    setUploading(true);
    try {
      const url = await onImageUpload(file);
      if (url) editor.chain().focus().setImage({ src: url }).run();
    } catch {
      // 上传失败的提示由宿主负责：编辑器不认识错误码，也不知道该弹在哪儿。
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b border-editor-toolbar-border bg-editor-toolbar-bg px-2 py-1.5">
      {/* Undo / redo */}
      <Tip label="撤销" shortcut="⌘Z">
        <Button
          variant="ghost"
          size="icon-xs"
          className="press-flat"
          onClick={() => editor.chain().focus().undo().run()}
          disabled={!editor.can().undo()}
          aria-label="撤销"
        >
          <Undo2 />
        </Button>
      </Tip>
      <Tip label="重做" shortcut="⇧⌘Z">
        <Button
          variant="ghost"
          size="icon-xs"
          className="press-flat"
          onClick={() => editor.chain().focus().redo().run()}
          disabled={!editor.can().redo()}
          aria-label="重做"
        >
          <Redo2 />
        </Button>
      </Tip>

      <Separator orientation="vertical" className="mx-1 h-5" />

      {/* Headings */}
      <DropdownMenu>
        <Tip label="段落样式">
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1 px-2 text-xs font-medium press-flat"
              // Visible label is "正文"; the accessible name must contain it
              // (axe `label-content-name-mismatch`), so the block name leads
              // and the control's purpose follows.
              aria-label="正文 段落样式"
            >
              <Heading2 className="size-4" />
              <span className="hidden sm:inline">正文</span>
            </Button>
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent align="start" className="min-w-[10rem]">
          <HeadingItem editor={editor} level={1} />
          <HeadingItem editor={editor} level={2} />
          <HeadingItem editor={editor} level={3} />
          <HeadingItem editor={editor} level={0} />
        </DropdownMenuContent>
      </DropdownMenu>

      <Separator orientation="vertical" className="mx-1 h-5" />

      {/* Inline marks */}
      <ToolbarToggle
        icon={<Bold />}
        label="加粗"
        shortcut="⌘B"
        pressed={editor.isActive("bold")}
        onPressedChange={() => editor.chain().focus().toggleBold().run()}
      />
      <ToolbarToggle
        icon={<Italic />}
        label="斜体"
        shortcut="⌘I"
        pressed={editor.isActive("italic")}
        onPressedChange={() => editor.chain().focus().toggleItalic().run()}
      />
      <ToolbarToggle
        icon={<UnderlineIcon />}
        label="下划线"
        shortcut="⌘U"
        pressed={editor.isActive("underline")}
        onPressedChange={() => editor.chain().focus().toggleUnderline().run()}
      />
      <ToolbarToggle
        icon={<Strikethrough />}
        label="删除线"
        shortcut="⇧⌘S"
        pressed={editor.isActive("strike")}
        onPressedChange={() => editor.chain().focus().toggleStrike().run()}
      />
      <ToolbarToggle
        icon={<Highlighter />}
        label="高亮"
        pressed={editor.isActive("highlight")}
        onPressedChange={() => editor.chain().focus().toggleHighlight().run()}
      />
      <ToolbarToggle
        icon={<Code />}
        label="行内代码"
        shortcut="⌘E"
        pressed={editor.isActive("code")}
        onPressedChange={() => editor.chain().focus().toggleCode().run()}
      />

      {/* Link */}
      <Popover
        open={linkOpen}
        onOpenChange={(open) => {
          setLinkOpen(open);
          if (open) setLinkHref(editor.getAttributes("link").href ?? "");
        }}
      >
        <Tip label="链接" shortcut="⌘K">
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              className={cn(
                "press-flat",
                editor.isActive("link") && "bg-primary-subtle text-primary-strong",
              )}
              aria-label="链接"
            >
              <Link2 />
            </Button>
          </PopoverTrigger>
        </Tip>
        <PopoverContent align="start" className="w-80 p-2.5">
          <label className="mb-1.5 block text-2xs font-semibold uppercase tracking-wider text-subtle-foreground">
            链接地址
          </label>
          <div className="flex gap-1.5">
            <Input
              autoFocus
              value={linkHref}
              onChange={(e) => setLinkHref(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyLink();
                }
                if (e.key === "Escape") setLinkOpen(false);
              }}
              placeholder="https://example.com"
              className="h-8 text-xs"
            />
            <Button size="sm" onClick={applyLink} className="h-8 px-3">
              应用
            </Button>
          </div>
          {editor.isActive("link") && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-1.5 h-7 w-full justify-start px-1.5 text-2xs text-destructive hover:bg-destructive-subtle"
              onClick={() => {
                editor.chain().focus().extendMarkRange("link").unsetLink().run();
                setLinkOpen(false);
              }}
            >
              移除链接
            </Button>
          )}
        </PopoverContent>
      </Popover>

      <Separator orientation="vertical" className="mx-1 h-5" />

      {/* Image */}
      {onImageUpload ? (
        <>
          <Tip label={uploading ? "正在上传" : "插入图片"}>
            <Button
              variant="ghost"
              size="icon-xs"
              className="press-flat"
              aria-label="插入图片"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus />
            </Button>
          </Tip>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={pickImage}
          />
        </>
      ) : null}

      <Separator orientation="vertical" className="mx-1 h-5" />

      {/* Blocks */}
      <ToolbarToggle
        icon={<List />}
        label="无序列表"
        shortcut="⇧⌘8"
        pressed={editor.isActive("bulletList")}
        onPressedChange={() => editor.chain().focus().toggleBulletList().run()}
      />
      <ToolbarToggle
        icon={<ListOrdered />}
        label="有序列表"
        shortcut="⇧⌘9"
        pressed={editor.isActive("orderedList")}
        onPressedChange={() => editor.chain().focus().toggleOrderedList().run()}
      />
      <ToolbarToggle
        icon={<Quote />}
        label="引用"
        shortcut="⇧⌘B"
        pressed={editor.isActive("blockquote")}
        onPressedChange={() => editor.chain().focus().toggleBlockquote().run()}
      />
      <ToolbarToggle
        icon={<Code2 />}
        label="代码块"
        shortcut="⌥⌘C"
        pressed={editor.isActive("codeBlock")}
        onPressedChange={() => editor.chain().focus().toggleCodeBlock().run()}
      />
      <Tip label="分割线">
        <Button
          variant="ghost"
          size="icon-xs"
          className="press-flat"
          onClick={() => editor.chain().focus().setHorizontalRule().run()}
          aria-label="分割线"
        >
          <Minus />
        </Button>
      </Tip>

      <Separator orientation="vertical" className="mx-1 h-5" />

      {/* Alignment */}
      <ToolbarToggle
        icon={<AlignLeft />}
        label="左对齐"
        pressed={editor.isActive({ textAlign: "left" })}
        onPressedChange={() => editor.chain().focus().setTextAlign("left").run()}
      />
      <ToolbarToggle
        icon={<AlignCenter />}
        label="居中"
        pressed={editor.isActive({ textAlign: "center" })}
        onPressedChange={() =>
          editor.chain().focus().setTextAlign("center").run()
        }
      />
      <ToolbarToggle
        icon={<AlignRight />}
        label="右对齐"
        pressed={editor.isActive({ textAlign: "right" })}
        onPressedChange={() =>
          editor.chain().focus().setTextAlign("right").run()
        }
      />
      <ToolbarToggle
        icon={<AlignJustify />}
        label="两端对齐"
        pressed={editor.isActive({ textAlign: "justify" })}
        onPressedChange={() =>
          editor.chain().focus().setTextAlign("justify").run()
        }
      />

      <div className="ml-auto flex items-center gap-0.5">
        <Tip label="清除格式">
          <Button
            variant="ghost"
            size="icon-xs"
            className="press-flat"
            onClick={() =>
              editor.chain().focus().clearNodes().unsetAllMarks().run()
            }
            aria-label="清除格式"
          >
            <RemoveFormatting />
          </Button>
        </Tip>
      </div>
    </div>
  );
}

function HeadingItem({ editor, level }: { editor: Editor; level: 0 | 1 | 2 | 3 }) {
  const labels = {
    0: "正文",
    1: "标题 1",
    2: "标题 2",
    3: "标题 3",
  } as const;

  const isActive =
    level === 0
      ? editor.isActive("paragraph")
      : editor.isActive("heading", { level });

  return (
    <button
      type="button"
      onClick={() => {
        if (level === 0) editor.chain().focus().setParagraph().run();
        else
          editor
            .chain()
            .focus()
            .toggleHeading({ level: level as 1 | 2 | 3 })
            .run();
      }}
      className={cn(
        "press flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left",
        "hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
        isActive && "bg-primary-subtle text-primary-strong",
      )}
      style={{
        fontSize: level === 1 ? "1rem" : level === 2 ? "0.9rem" : "0.85rem",
        fontWeight: level === 0 ? 400 : 600,
      }}
    >
      {level === 0 ? <Heading3 className="size-4 opacity-0" /> : null}
      {level === 1 ? <Heading1 className="size-4" /> : null}
      {level === 2 ? <Heading2 className="size-4" /> : null}
      {level === 3 ? <Heading3 className="size-4" /> : null}
      {labels[level]}
    </button>
  );
}
