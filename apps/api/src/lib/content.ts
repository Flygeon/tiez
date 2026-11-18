import sanitizeHtml from "sanitize-html";
import { convert } from "html-to-text";

/**
 * 正文处理。
 *
 * 一条正文在库里有三份：
 *   body_md   —— 用户提交的原始 Markdown，编辑时回填
 *   body_html —— sanitize 之后的 HTML，前端只渲染这个
 *   body_text —— 纯文本，检索用（jieba 切词的输入）
 *
 * 三份都在服务端算一次。前端不做任何净化：前端净化意味着规则要在两处保持一致，
 * 而两处不一致时坏掉的是「看起来正常、实际被绕过」的那一侧。
 */

/**
 * 允许的标签与属性。
 *
 * 白名单从「编辑器真的会产出什么」倒推：TipTap 的 StarterKit + Link + TextAlign
 * + Highlight 一共就这些。多一个标签就多一个被滥用的面，比如 iframe、form、
 * style 属性（它能带出 expression/url()），一个都不留。
 */
const ALLOWED_TAGS = [
  "p", "br", "strong", "em", "s", "u", "code", "pre",
  "blockquote", "ul", "ol", "li",
  "h1", "h2", "h3", "h4",
  "a", "hr", "mark", "span", "div",
  /**
   * img 只在 src 指向本站 /uploads/ 时保留（见下面的 exclusiveFilter）。
   * 不收外链图片：那会把用户的阅读行为泄露给第三方图床，
   * 而且图床一挂，正文里就留下一排裂图。
   */
  "img",
];

export interface SanitizeResult {
  html: string;
  text: string;
}

export function sanitizeBody(dirty: string): SanitizeResult {
  const html = sanitizeHtml(dirty, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      // 代码块的语言标记由 shiki 写进 class（language-xxx），
      // 只放行这一个类名前缀模式，其它 class 一律丢掉。
      code: ["class"],
      pre: ["class"],
      span: ["class"],
      div: ["class"],
      img: ["src", "alt", "width", "height"],
    },
    allowedClasses: {
      code: ["language-*", "shiki"],
      pre: ["shiki", "language-*"],
      span: ["shiki-*", "line"],
      div: ["shiki-*"],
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
    // 不解析实体之外的任何东西；disallowedTagsMode 用 discard 而不是 escape，
    // 否则 <script>alert(1)</script> 会变成可见文本，读者以为那是正文。
    disallowedTagsMode: "discard",
    /**
     * 只留本站上传的图片。
     *
     * src 必须以 /uploads/ 开头：外链会让读者的 IP 与阅读习惯漏给第三方，
     * data: 则是把一张图塞进正文里（上限 6 万字，一张 base64 图就能撑满）。
     */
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

/** 从正文里截一段摘要，按字符数（不是字节）截，中文不会被切成半个字。 */
export function excerptOf(text: string, maxChars = 180): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= maxChars) return flat;
  return `${flat.slice(0, maxChars)}…`;
}
