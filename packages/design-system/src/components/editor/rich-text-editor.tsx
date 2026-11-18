import { useEffect } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TextAlign from "@tiptap/extension-text-align";
import Highlight from "@tiptap/extension-highlight";
import Image from "@tiptap/extension-image";
import { cn } from "../../lib/utils";
import { EditorToolbar } from "./editor-toolbar";

export interface RichTextEditorProps {
  /** Initial HTML content. The editor is uncontrolled after mount. */
  content?: string;
  placeholder?: string;
  /**
   * Accessible name for the contenteditable surface. A `contenteditable` with
   * `role="textbox"` has no text content of its own that a screen reader can
   * borrow, so it needs an explicit name. Defaults to the placeholder.
   */
  ariaLabel?: string;
  className?: string;
  /** Receives the editor instance for host-level commands (save, focus). */
  onReady?: (editor: Editor) => void;
  editable?: boolean;
  /**
   * 插入图片。宿主负责上传，返回图片地址；返回 null 表示放弃插入。
   *
   * 编辑器只管「挑一个文件、问宿主要地址、把图放进去」，
   * 不认识上传接口、也不知道文件存到了哪里 —— 那属于宿主的事。
   */
  onImageUpload?: (file: File) => Promise<string | null>;
}

const defaultContent = `
<h1>Flygeon 富文本编辑器</h1>
<p>这是一个基于 <strong>TipTap</strong>（ProseMirror）、<strong>Radix UI</strong> 与 <strong>Tailwind CSS</strong> 构建的编辑器。排版系统由 Design System 的语义 token 驱动，切换主题不会丢失任何样式细节。</p>
<h2>排版层级</h2>
<p>正文使用衬线字体以获得长文阅读的舒适度，标题与界面元素使用无衬线字体形成层级对比。行高、字距与段间距都经过调校，而不是直接套用默认值。</p>
<h3>列表与引用</h3>
<ul>
  <li>无序列表项，支持嵌套<ul><li>第二层项目</li></ul></li>
  <li>行内 <code>代码</code> 与 <em>斜体</em> 和 <s>删除线</s></li>
</ul>
<ol>
  <li>有序列表第一项</li>
  <li>有序列表第二项</li>
</ol>
<blockquote><p>引用块用左侧边线标记，颜色取自 blockquote border token，深浅主题各自独立。</p></blockquote>
<h3>代码块</h3>
<pre><code>const editor = useEditor({
  extensions: [StarterKit, Placeholder.configure({})],
})</code></pre>
<hr>
<p>用工具条试试加粗、高亮、对齐和链接。选中一段文字后点击链接图标即可编辑。</p>`;

export function RichTextEditor({
  content = defaultContent,
  placeholder = "开始写作，或者输入 / 唤起命令……",
  ariaLabel,
  className,
  onReady,
  editable = true,
  onImageUpload,
}: RichTextEditorProps) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4] },
        link: { openOnClick: false, autolink: true, linkOnPaste: true },
        codeBlock: { HTMLAttributes: { spellcheck: "false" } },
      }),
      Placeholder.configure({ placeholder }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Highlight.configure({ multicolor: false }),
      // 图片按块级元素插入。不收 base64：一张内联图就能把正文撑到几 MB，
      // 而正文要进检索、要进列表摘要，没道理背着图片走。
      Image.configure({ inline: false, allowBase64: false }),
    ],
    content,
    editable,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: cn(
          "fds-prose min-h-[26rem] px-10 py-9 focus:outline-none",
          !editable && "opacity-60",
        ),
        spellcheck: "true",
        "aria-label": ariaLabel ?? placeholder,
      },
    },
  });

  useEffect(() => {
    if (editor && onReady) onReady(editor);
  }, [editor, onReady]);

  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden rounded-lg border border-border bg-editor-bg shadow-sm",
        "transition-shadow duration-[var(--duration-base)] ease-[var(--ease-out-quad)]",
        "focus-within:border-border-strong focus-within:shadow-md",
        className,
      )}
    >
      {editable ? (
        <EditorToolbar editor={editor} onImageUpload={onImageUpload} />
      ) : null}
      <EditorContent editor={editor} className="min-h-0 flex-1" />
    </div>
  );
}

export { defaultContent };
