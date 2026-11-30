import sanitizeHtml from "sanitize-html";
import { convert } from "html-to-text";
import MarkdownIt from "markdown-it";
import { createHighlighter, type Highlighter } from "shiki";

/** 一条正文在库存三份：body_md 原文（Markdown）供编辑回填、body_html 渲染并净化后供展示、body_text 供检索 */

const SHIKI_LANGS = [
  "javascript", "typescript", "tsx", "jsx", "json", "bash", "shell", "sh",
  "sql", "python", "go", "rust", "html", "css", "yaml", "markdown", "diff",
  "dockerfile", "nginx", "xml",
] as const;

let highlighter: Highlighter | null = null;
const highlighterReady = createHighlighter({
  themes: ["github-light", "github-dark"],
  langs: [...SHIKI_LANGS],
})
  .then((instance) => {
    highlighter = instance;
    return instance;
  })
  .catch(() => null);

/** 供启动时预热，确保首条带代码块请求直接命中高亮。 */
export async function initHighlighter(): Promise<void> {
  await highlighterReady;
}

/** 白名单按 Markdown 渲染的实际产出倒推，多一个标签多一个滥用面 */
const ALLOWED_TAGS = [
  "p", "br", "strong", "em", "s", "del", "u", "code", "pre",
  "blockquote", "ul", "ol", "li",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "a", "hr", "mark", "span", "div",
  "table", "thead", "tbody", "tr", "th", "td",
  /** img 只在 src 指向本站 /uploads/ 时保留，不收外链图与 data:，见下面的 exclusiveFilter */
  "img",
];

/**
 * 正文从 Markdown 渲染。三个开关都是有意为之：
 * html:false —— 不解析正文里的原始 HTML，注入面从入口就关掉；
 * linkify:true —— 贴裸链接是论坛常态；
 * breaks:true —— 按一次回车就是换行，和大多数人直觉一致。
 */
const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  highlight(str, lang) {
    if (!highlighter || !lang) return "";
    const normalized = lang.trim().toLowerCase();
    if (!highlighter.getLoadedLanguages().includes(normalized)) return "";
    try {
      return highlighter.codeToHtml(str, {
        lang: normalized,
        themes: { light: "github-light", dark: "github-dark" },
        defaultColor: false,
      });
    } catch {
      return "";
    }
  },
});

/** Markdown → 净化后的 HTML + 纯文本。渲染与清洗必须成对调用，不要只走一半。 */
export function renderMarkdown(source: string): SanitizeResult {
  return sanitizeBody(markdown.render(source));
}

export interface SanitizeResult {
  html: string;
  text: string;
}

export function sanitizeBody(dirty: string): SanitizeResult {
  const html = sanitizeHtml(dirty, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      // 代码块的语言标记由 shiki 写进 class（language-xxx），只放行 shiki 产出的前缀
      code: ["class"],
      pre: ["class"],
      span: ["class", "style"],
      div: ["class"],
      img: ["src", "alt", "width", "height"],
    },
    allowedClasses: {
      code: ["language-*", "shiki"],
      pre: ["shiki", "shiki-themes", "github-light", "github-dark", "language-*"],
      span: ["shiki-*", "line"],
      div: ["shiki-*"],
    },
    allowedStyles: {
      span: {
        "--shiki-light": [/^#[0-9a-fA-F]{3,8}$/],
        "--shiki-dark": [/^#[0-9a-fA-F]{3,8}$/],
      },
    },
    // 只允许 http/https/mailto 与站内相对路径。javascript: 与 data: 直接丢。
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: { a: ["http", "https", "mailto"] },
    transformTags: {
      // 外链一律加 rel，防止 window.opener 反向控制与 referrer 泄漏。
      a: (tagName, attribs) => ({
        tagName,
        attribs: {
          ...attribs,
          rel: "nofollow noopener noreferrer",
          ...(attribs.href?.startsWith("http") ? { target: "_blank" } : {}),
        },
      }),
    },
    // 不用 escape 而用 discard，否则 <script>alert(1)</script> 会变成读者以为的正文
    disallowedTagsMode: "discard",
    /** 只留本站上传的图片：src 必须以 /uploads/ 开头，外链会泄露读者 IP，data: 会撑满正文上限 */
    // exclusiveFilter 返回 true 表示「丢掉这个元素」，不是「保留」。
    exclusiveFilter: (frame) =>
      frame.tag === "img" && !(frame.attribs.src ?? "").startsWith("/uploads/"),
  });

  return { html, text: htmlToPlainText(html) };
}

/** HTML → 纯文本。给检索与摘要用。 */
export function htmlToPlainText(html: string): string {
  return convert(html, {
    wordwrap: false,
    selectors: [
      // 代码块保留内容但不要装饰性的行号与边框字符。
      { selector: "pre", format: "block" },
      { selector: "a", options: { ignoreHref: true } },
      { selector: "img", format: "skip" },
    ],
  }).trim();
}
