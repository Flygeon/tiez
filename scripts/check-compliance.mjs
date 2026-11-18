#!/usr/bin/env node
/**
 * =============================================================================
 * 设计系统遵守检测器（Flygeon Design System / FDS）
 * -----------------------------------------------------------------------------
 * 用途：检查应用层源码是否遵守设计系统约束，由「npm run check」调用。
 *
 * 设计要点：
 *   1. 先做词法预处理：把注释替换成空格（保留换行，行号不漂移），同时记录
 *      「哪些字符属于代码区」（code mask）。字符串既不是注释，也不算代码区。
 *   2. 所有规则都在「剥离注释后的文本」上运行，因此注释里写的违规样例不会被
 *      误报；行/列号仍与原始文件一致；打印源码行时使用原始文本。
 *   3. 规则互不吞并：一个文件可以同时命中多条规则；同一位置同一规则只报一次。
 *   4. 零第三方依赖：只用 node: 内置模块，Node >= 20，ESM。
 *
 * 退出码：0 通过（或无可扫描文件）/ 1 发现违规 / 2 参数错误
 * =============================================================================
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

/* =============================================================================
 * 第 1 节  扫描配置
 * ========================================================================== */

/**
 * 默认扫描根：只扫前端应用。DS-* 是 UI 层规则，服务端（apps/api）不渲染任何东西，
 * 套用这些规则只会产生噪声，而噪声会让人开始想要豁免——那正是规则被绕过的开端。
 * 每个根都是一个独立的应用，DS-WIRING 按应用分别判定（见 checkStyleWiring）。
 */
export const DEFAULT_ROOTS = ["apps/web", "apps/preview", "src"];

/** 按脚本规则检查的后缀。 */
const SCRIPT_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

/** 按 DS-CSS 规则检查的后缀。 */
const STYLE_EXTS = new Set([".css"]);

/** 直接跳过的目录（构建产物、依赖、工具缓存）。 */
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  "vendor",
  ".git",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  ".output",
]);

/**
 * 跳过的文件：这些是构建/工具配置与生成产物，不属于「应用源码」，
 * 它们合法地依赖 vite / tailwindcss 等构建期包。
 * 注意：这不是代码里的「忽略注释」，而是扫描范围的划定，无法被源码关掉。
 */
const SKIP_FILE_PATTERNS = [
  /^(?:vite|vitest|tailwind|postcss|next|nuxt|eslint|playwright|prettier|commitlint|stylelint)\.config\.[cm]?[jt]s$/,
  /^tsconfig(?:\.[\w.-]+)?\.json$/,
  /\.d\.ts$/,
];

/** 打印源码行时的最大长度。 */
const MAX_SOURCE_LINE = 160;

/** 无可扫描文件时的提示语（契约的一部分，测试会断言）。 */
const NO_SOURCE_MESSAGE = "未发现可扫描的应用源码";

/* =============================================================================
 * 第 2 节  词法预处理：剥离注释 + 标记代码区
 * -----------------------------------------------------------------------------
 * 输出与输入等长：注释字符被替换成空格（换行保留），因此任何下标都能直接映射
 * 回原始文件的行/列。code[i] === 1 表示第 i 个字符属于「可执行代码」，
 * 0 表示属于注释或字符串。
 * ========================================================================== */

const BACKTICK = String.fromCharCode(96);
const DQUOTE = String.fromCharCode(34);
const SQUOTE = String.fromCharCode(39);
const WORD_CHAR_RE = /[A-Za-z0-9_$]/;

/**
 * @param {string} source 原始源码
 * @returns {{ text: string, code: Uint8Array }} 剥离注释后的文本 + 代码区掩码
 */
export function tokenize(source) {
  const length = source.length;
  const out = new Array(length);
  const code = new Uint8Array(length);
  let mode = "code";
  let i = 0;

  while (i < length) {
    const ch = source[i];
    const next = i + 1 < length ? source[i + 1] : "";

    if (mode === "code") {
      // 行注释。前一个字符是冒号时是「://」协议前缀，不是注释。
      if (ch === "/" && next === "/" && source[i - 1] !== ":") {
        mode = "line";
        out[i] = " ";
        code[i] = 0;
        i += 1;
        continue;
      }
      if (ch === "/" && next === "*") {
        mode = "block";
        out[i] = " ";
        code[i] = 0;
        i += 1;
        continue;
      }
      if (ch === DQUOTE || ch === SQUOTE || ch === BACKTICK) {
        const prev = i > 0 ? source[i - 1] : "";
        // JSX 文本里的撇号（Don't）不能当成字符串起点，否则会吞掉同一行后面的代码。
        if (ch !== BACKTICK && WORD_CHAR_RE.test(prev)) {
          out[i] = ch;
          code[i] = 1;
          i += 1;
          continue;
        }
        mode = ch === DQUOTE ? "dq" : ch === SQUOTE ? "sq" : "tpl";
        out[i] = ch;
        code[i] = 0;
        i += 1;
        continue;
      }
      out[i] = ch;
      code[i] = 1;
      i += 1;
      continue;
    }

    if (mode === "line") {
      if (ch === "\n") {
        mode = "code";
        out[i] = ch;
        code[i] = 1;
        i += 1;
        continue;
      }
      out[i] = " ";
      code[i] = 0;
      i += 1;
      continue;
    }

    if (mode === "block") {
      if (ch === "*" && next === "/") {
        out[i] = " ";
        code[i] = 0;
        out[i + 1] = " ";
        code[i + 1] = 0;
        i += 2;
        mode = "code";
        continue;
      }
      if (ch === "\n") {
        out[i] = "\n";
        code[i] = 1;
      } else {
        out[i] = " ";
        code[i] = 0;
      }
      i += 1;
      continue;
    }

    // 字符串模式：内容原样保留（import 说明符、class 字符串都要读），但不属于代码区。
    if (ch === "\\") {
      out[i] = ch;
      code[i] = 0;
      if (next) {
        out[i + 1] = next;
        code[i + 1] = 0;
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    if (
      (mode === "dq" && ch === DQUOTE) ||
      (mode === "sq" && ch === SQUOTE) ||
      (mode === "tpl" && ch === BACKTICK)
    ) {
      out[i] = ch;
      code[i] = 0;
      mode = "code";
      i += 1;
      continue;
    }
    if (ch === "\n" && mode !== "tpl") {
      // 未闭合的单行字符串：按行截断，避免一处撇号吞掉后面所有行。
      mode = "code";
      out[i] = ch;
      code[i] = 1;
      i += 1;
      continue;
    }
    out[i] = ch;
    code[i] = 0;
    i += 1;
  }

  return { text: out.join(""), code };
}

/** 计算每行起始下标（1-based 行号 = 下标 + 1）。 */
export function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

/** 把字符下标换算成 1-based 行号/列号。 */
export function positionOf(lineStarts, index) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high + 1) / 2);
    if (lineStarts[mid] <= index) low = mid;
    else high = mid - 1;
  }
  return { line: low + 1, column: index - lineStarts[low] + 1 };
}

/* =============================================================================
 * 第 3 节  规则表
 * -----------------------------------------------------------------------------
 *   DS-IMPORT     依赖白名单            detectImport
 *   DS-DEEP       禁止深层导入          detectDeepImport
 *   DS-COMPONENT  禁止原生控件          detectNativeTag
 *   DS-COLOR      禁止裸色值            detectColor
 *   DS-PALETTE    禁止默认调色板        detectPalette
 *   DS-ARBITRARY  禁止任意值            detectArbitrary
 *   DS-SPACING    间距刻度              detectSpacing
 *   DS-TYPE       字号/字重/圆角/阴影   detectType
 *   DS-INLINE     禁止内联外观属性      detectInlineStyle
 *   DS-CSS        应用层 CSS 约束       detectCss
 *   DS-WIRING     样式接入（项目级）    checkStyleWiring
 * ========================================================================== */

/** 遍历所有正则匹配（自动重置 lastIndex，零长度匹配也不会死循环）。 */
function eachMatch(re, text, visit) {
  re.lastIndex = 0;
  let match = re.exec(text);
  while (match !== null) {
    visit(match);
    if (match[0].length === 0) re.lastIndex += 1;
    match = re.exec(text);
  }
}

/* ------------------------------- DS-IMPORT -------------------------------- */

const DESIGN_SYSTEM = "@flygeon/design-system";
const DESIGN_SYSTEM_STYLES = DESIGN_SYSTEM + "/styles.css";
const STYLE_ENTRY = DESIGN_SYSTEM_STYLES;

/** import ... from "X" / import "X" / export ... from "X" / require("X") / import("X") */
const SPECIFIER_PATTERNS = [
  /\bfrom\s*(["'])([^"'\n]+)\1/g,
  /\bimport\s*(["'])([^"'\n]+)\1/g,
  /\brequire\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g,
  /\bimport\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g,
];

/** 收集文件里全部模块说明符（去重，按出现顺序）。 */
export function collectModuleSpecifiers(text) {
  const specs = [];
  const seen = new Set();
  for (const pattern of SPECIFIER_PATTERNS) {
    eachMatch(pattern, text, (match) => {
      const spec = match[2];
      if (!spec) return;
      const index = match.index + match[0].indexOf(spec);
      const key = index + ":" + spec;
      if (seen.has(key)) return;
      seen.add(key);
      specs.push({ spec, index });
    });
  }
  return specs.sort((a, b) => a.index - b.index);
}

/**
 * 运行时依赖白名单（准则十的「两级白名单」）。
 *
 * UI 依赖那一级是封闭的：`@flygeon/design-system` 与 `lucide-react`，由 DESIGN_SYSTEM 常量
 * 与下面的 UI_PACKAGES 单独判定，永远不会出现在这张表里——表里加任何一条 UI 库都算违规。
 *
 * `react` / `react-dom` 留在表里不是遗漏：前端是 Preact，`preact/compat` 把这两个说明符
 * 别名到 Preact 上，应用代码里写 `import { useState } from "react"` 是主流 Preact 写法，
 * 检测器放行的是这个说明符，不是引入了第二个框架。
 */
const WHITELISTED_PACKAGES = [
  "react",
  "react-dom",
  "preact",
  "preact-iso",
  "@tanstack/preact-query",
  "zod",
  // 通行密钥要在浏览器里调 WebAuthn：编码/解码 ArrayBuffer、拼 PublicKeyCredential
  // 的 JSON 形态都得跟服务端严格对齐。这段协议细节手写一次就是几十行极易写错的
  // 位运算，交给 @simplewebauthn/browser（与服务端同一作者、同版本配套）。
  // 它不产出任何 UI，也不带样式，所以不属于准则十那张封闭的 UI 依赖表。
  "@simplewebauthn/browser",
];

/** UI 依赖（封闭，永不扩表）：只可能由设计系统提供。 */
const UI_PACKAGES = ["lucide-react"];

/** 白名单判断：运行时依赖、UI 依赖、设计系统包根与样式、相对路径、@/ 别名。 */
function isWhitelistedSpecifier(spec) {
  if (spec === "." || spec === "..") return true;
  if (spec.startsWith("./") || spec.startsWith("../")) return true;
  if (spec.startsWith("@/")) return true;
  for (const name of WHITELISTED_PACKAGES) {
    if (spec === name || spec.startsWith(name + "/")) return true;
  }
  for (const name of UI_PACKAGES) {
    if (spec === name || spec.startsWith(name + "/")) return true;
  }
  if (spec === DESIGN_SYSTEM || spec === DESIGN_SYSTEM_STYLES) return true;
  return false;
}

/** 从说明符里取包名（用于消息）。 */
function packageNameOf(spec) {
  const parts = spec.split("/");
  if (spec.startsWith("@") && parts.length >= 2) return parts[0] + "/" + parts[1];
  return parts[0];
}

/** DS-IMPORT：说明符不在白名单即违规。 */
function detectImport(ctx) {
  const findings = [];
  for (const item of collectModuleSpecifiers(ctx.text)) {
    const spec = item.spec;
    if (isWhitelistedSpecifier(spec)) continue;
    // 设计系统的深层导入由 DS-DEEP 负责，避免同一条 import 报两条规则。
    if (spec.startsWith(DESIGN_SYSTEM + "/")) continue;
    findings.push({
      index: item.index,
      message:
        '模块说明符 "' +
        spec +
        '" 不在依赖白名单内：只允许 @flygeon/design-system、lucide-react 与已登记的运行时依赖（react、react-dom、preact、preact-iso、@tanstack/preact-query、zod）、相对路径与 @/ 别名；违规包名：' +
        packageNameOf(spec),
    });
  }
  return findings;
}

/* -------------------------------- DS-DEEP --------------------------------- */

/** DS-DEEP：设计系统只允许从包根导入，样式仅允许 styles.css。 */
function detectDeepImport(ctx) {
  const findings = [];
  for (const item of collectModuleSpecifiers(ctx.text)) {
    const spec = item.spec;
    if (!spec.startsWith(DESIGN_SYSTEM + "/")) continue;
    if (spec === DESIGN_SYSTEM_STYLES) continue;
    findings.push({
      index: item.index,
      message:
        '禁止深层导入 "' +
        spec +
        '"：必须从包根 "' +
        DESIGN_SYSTEM +
        '" 导入；样式仅允许 "' +
        DESIGN_SYSTEM_STYLES +
        '"',
    });
  }
  return findings;
}

/* ------------------------------ DS-COMPONENT ------------------------------ */

const NATIVE_TAGS = new Map([
  ["button", "Button"],
  ["input", "Input"],
  ["select", "Select"],
  ["textarea", "Textarea"],
  ["hr", "Separator"],
  ["progress", "Progress"],
  ["table", "Table"],
  ["thead", "TableHeader"],
  ["tbody", "TableBody"],
  ["tfoot", "TableFooter"],
  ["tr", "TableRow"],
  ["th", "TableHead"],
  ["td", "TableCell"],
]);

const JSX_TAG_RE = /<(\/?)([A-Za-z][\w.-]*)/g;

/** DS-COMPONENT：只匹配 JSX 标签（<button> 与 </button>），且必须在代码区。 */
function detectNativeTag(ctx) {
  const findings = [];
  eachMatch(JSX_TAG_RE, ctx.text, (match) => {
    if (!ctx.code[match.index]) return;
    const rawTag = match[2];
    if (rawTag !== rawTag.toLowerCase()) return; // <Button /> 是设计系统组件
    const replacement = NATIVE_TAGS.get(rawTag);
    if (!replacement) return;
    findings.push({
      index: match.index,
      message: "禁止使用原生 <" + rawTag + "> 标签：请改用设计系统组件 <" + replacement + ">",
    });
  });
  return findings;
}

/* -------------------------------- DS-COLOR -------------------------------- */

const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const FUNCTIONAL_COLOR_RE = /\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\s*\(/g;

/** DS-COLOR：脚本里的裸色值。 */
function detectColor(ctx) {
  const findings = [];
  eachMatch(HEX_COLOR_RE, ctx.text, (match) => {
    findings.push({
      index: match.index,
      message: '禁止裸色值 "' + match[0] + '"：颜色只能使用语义 token（如 text-foreground / bg-background / border-border）',
    });
  });
  eachMatch(FUNCTIONAL_COLOR_RE, ctx.text, (match) => {
    findings.push({
      index: match.index,
      message: '禁止裸色值 "' + match[0] + '"：颜色只能使用语义 token（如 text-foreground / bg-background / border-border）',
    });
  });
  return findings;
}

/* ------------------------------- DS-PALETTE ------------------------------- */

const PALETTE_PREFIXES = [
  "bg",
  "text",
  "border-x",
  "border-y",
  "border-t",
  "border-r",
  "border-b",
  "border-l",
  "border-s",
  "border-e",
  "border",
  "ring-offset",
  "ring",
  "fill",
  "stroke",
  "from",
  "via",
  "to",
  "divide",
  "outline",
  "shadow",
  "decoration",
  "accent",
  "caret",
  "placeholder",
];

const PALETTE_COLORS = [
  "slate",
  "gray",
  "zinc",
  "neutral",
  "stone",
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
  "black",
  "white",
];

const PALETTE_RE = new RegExp(
  "(?<![\\w-])(?:" +
    PALETTE_PREFIXES.join("|") +
    ")-(?:" +
    PALETTE_COLORS.join("|") +
    ")(?:-(?:50|[1-9]00|950))?(?![\\w-])",
  "g"
);

/** DS-PALETTE：Tailwind 默认调色板工具类。 */
function detectPalette(ctx) {
  const findings = [];
  eachMatch(PALETTE_RE, ctx.text, (match) => {
    findings.push({
      index: match.index,
      message: '禁止使用 Tailwind 默认调色板类 "' + match[0] + '"：颜色只能用语义 token（如 bg-background / text-foreground）',
    });
  });
  return findings;
}

/* ------------------------------ DS-ARBITRARY ------------------------------ */

/**
 * 任意「变体」前缀（data-[state=open] 之类）不是任意值，放行；
 * 其余 前缀-[内容] 一律视为任意值。
 */
const ARBITRARY_VARIANT_PREFIXES = new Set([
  "data",
  "aria",
  "supports",
  "has",
  "group",
  "peer",
  "not",
  "in",
  "nth",
  "child",
  "descendant",
  "min",
  "max",
  "container",
  "theme",
  "starting",
]);

const ARBITRARY_RE = /(?<![\w-])([a-z][a-z0-9]*(?:-[a-z0-9]+)*)-\[([^\]\n]+)\]/g;

/** DS-ARBITRARY：禁止 xx-[任意值]。 */
function detectArbitrary(ctx) {
  const findings = [];
  eachMatch(ARBITRARY_RE, ctx.text, (match) => {
    if (ARBITRARY_VARIANT_PREFIXES.has(match[1])) return;
    findings.push({
      index: match.index,
      message: '禁止任意值 "' + match[0] + '"：只能使用设计系统提供的刻度（间距 / 字号 / 圆角 / 阴影）',
    });
  });
  return findings;
}

/* ------------------------------- DS-SPACING ------------------------------- */

const SPACING_SCALE = new Set([
  "0",
  "0.5",
  "1",
  "1.5",
  "2",
  "2.5",
  "3",
  "3.5",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "11",
  "12",
  "14",
  "16",
  "18",
  "20",
  "22",
  "24",
  "28",
  "32",
  "36",
  "40",
  "44",
  "48",
  "52",
  "56",
  "60",
  "64",
  "72",
  "80",
  "96",
]);

const SPACING_PREFIXES = [
  "inset-x",
  "inset-y",
  "space-x",
  "space-y",
  "gap-x",
  "gap-y",
  "inset",
  "right",
  "bottom",
  "start",
  "size",
  "left",
  "top",
  "end",
  "gap",
  "px",
  "py",
  "pt",
  "pr",
  "pb",
  "pl",
  "ps",
  "pe",
  "mx",
  "my",
  "mt",
  "mr",
  "mb",
  "ml",
  "p",
  "m",
  "w",
  "h",
];

const SPACING_RE = new RegExp(
  "(?<![\\w-])-?(?:" + SPACING_PREFIXES.join("|") + ")-(-?\\d+(?:\\.\\d+)?)(?![\\w.])",
  "g"
);

/** DS-SPACING：间距刻度只允许固定集合；非数字值（auto/full/px/1-2 分数）不检查。 */
function detectSpacing(ctx) {
  const findings = [];
  eachMatch(SPACING_RE, ctx.text, (match) => {
    if (SPACING_SCALE.has(match[1])) return;
    findings.push({
      index: match.index,
      message:
        '间距刻度不合规 "' +
        match[0] +
        '"：只允许 0 / 0.5 / 1 / 1.5 / 2 / 2.5 / 3 / 3.5 / 4 / 5 / 6 / 7 / 8 / 9 / 10 / 11 / 12 / 14 / 16 / 18 / 20 / 22 / 24 / 28 / 32 / 36 / 40 / 44 / 48 / 52 / 56 / 60 / 64 / 72 / 80 / 96',
    });
  });
  return findings;
}

/* -------------------------------- DS-TYPE --------------------------------- */

const TYPE_FONT_SIZE_BAD_RE = /(?<![\w-])text-([5-9]xl)(?![\w-])/g;
const TYPE_FONT_WEIGHT_BAD_RE = /(?<![\w-])font-(thin|extralight|light|extrabold|black)(?![\w-])/g;
const TYPE_RADIUS_BAD_RE = /(?<![\w-])rounded(?:-(?:t|r|b|l|tl|tr|bl|br|s|e|ss|se|es|ee))?-(3xl|4xl)(?![\w-])/g;
const TYPE_SHADOW_BAD_RE = /(?<![\w-])shadow-(2xl|inner)(?![\w-])/g;

/** DS-TYPE：字号 / 字重 / 圆角 / 阴影刻度。 */
function detectType(ctx) {
  const findings = [];
  eachMatch(TYPE_FONT_SIZE_BAD_RE, ctx.text, (match) => {
    findings.push({
      index: match.index,
      message: '字号刻度不合规 "' + match[0] + '"：只允许 text-2xs / xs / sm / base / md / lg / xl / 2xl / 3xl / 4xl',
    });
  });
  eachMatch(TYPE_FONT_WEIGHT_BAD_RE, ctx.text, (match) => {
    findings.push({
      index: match.index,
      message: '字重不合规 "' + match[0] + '"：只允许 font-normal / medium / semibold / bold',
    });
  });
  eachMatch(TYPE_RADIUS_BAD_RE, ctx.text, (match) => {
    findings.push({
      index: match.index,
      message:
        '圆角不合规 "' + match[0] + '"：只允许 rounded-none / xs / sm / md / lg / xl / 2xl / full / card 及其方向变体',
    });
  });
  eachMatch(TYPE_SHADOW_BAD_RE, ctx.text, (match) => {
    findings.push({
      index: match.index,
      message: '阴影不合规 "' + match[0] + '"：只允许 shadow-none / 2xs / xs / sm / md / lg / xl / lift',
    });
  });
  return findings;
}

/* ------------------------------- DS-INLINE -------------------------------- */

const INLINE_STYLE_RE = /style\s*=\s*\{\s*\{/g;

const INLINE_BANNED_PROPS = [
  "backgroundColor",
  "borderColor",
  "borderRadius",
  "boxShadow",
  "fontSize",
  "background",
  "padding",
  "margin",
  "border",
  "color",
  "gap",
];

const INLINE_PROP_RE = new RegExp("(?<![\\w$])(" + INLINE_BANNED_PROPS.join("|") + ")\\s*:", "g");

/** 找到 style={{ 之后的配对 }（跳过字符串/注释区）。 */
function findObjectEnd(text, code, start) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (!code[i]) continue;
    const ch = text[i];
    if (ch === "{") {
      depth += 1;
      continue;
    }
    if (ch === "}") {
      if (depth === 0) return i;
      depth -= 1;
    }
  }
  return -1;
}

/** DS-INLINE：内联样式里禁止外观属性（width/height/transform 等动态值放行）。 */
function detectInlineStyle(ctx) {
  const findings = [];
  eachMatch(INLINE_STYLE_RE, ctx.text, (match) => {
    if (!ctx.code[match.index]) return;
    const bodyStart = match.index + match[0].length;
    const bodyEnd = findObjectEnd(ctx.text, ctx.code, bodyStart);
    if (bodyEnd < 0) return;
    const body = ctx.text.slice(bodyStart, bodyEnd);
    eachMatch(INLINE_PROP_RE, body, (propMatch) => {
      findings.push({
        index: bodyStart + propMatch.index,
        message:
          '内联样式禁止设置 "' +
          propMatch[1] +
          '" 属性：外观必须改用设计系统 class 与语义 token（仅允许 width / height / transform 等动态值）',
      });
    });
  });
  return findings;
}

/* --------------------------------- DS-CSS --------------------------------- */

const CSS_TOKEN_DEFINITION_RE =
  /(?<![\w-])(--(?:color-[\w-]+|spacing[\w-]*|radius-[\w-]+|shadow-[\w-]+|text-[\w-]+))\s*:/g;

/** DS-CSS：应用层 CSS 不得出现裸色值，不得重定义设计 token。 */
function detectCss(ctx) {
  const findings = [];
  eachMatch(HEX_COLOR_RE, ctx.text, (match) => {
    findings.push({
      index: match.index,
      message: '应用层 CSS 禁止裸色值 "' + match[0] + '"：请引用设计系统的语义 token',
    });
  });
  eachMatch(FUNCTIONAL_COLOR_RE, ctx.text, (match) => {
    findings.push({
      index: match.index,
      message: '应用层 CSS 禁止裸色值 "' + match[0] + '"：请引用设计系统的语义 token',
    });
  });
  eachMatch(CSS_TOKEN_DEFINITION_RE, ctx.text, (match) => {
    findings.push({
      index: match.index,
      message: '应用层 CSS 禁止重定义设计 token "' + match[1] + '"：token 只能在设计系统内定义',
    });
  });
  return findings;
}

/* =============================== 规则注册表 =============================== */

export const RULES = [
  { id: "DS-IMPORT", title: "依赖白名单", scope: "script", detect: detectImport },
  { id: "DS-DEEP", title: "禁止设计系统深层导入", scope: "script", detect: detectDeepImport },
  { id: "DS-COMPONENT", title: "禁止原生控件", scope: "script", detect: detectNativeTag },
  { id: "DS-COLOR", title: "禁止裸色值", scope: "script", detect: detectColor },
  { id: "DS-PALETTE", title: "禁止默认调色板", scope: "script", detect: detectPalette },
  { id: "DS-ARBITRARY", title: "禁止任意值", scope: "script", detect: detectArbitrary },
  { id: "DS-SPACING", title: "间距刻度", scope: "script", detect: detectSpacing },
  { id: "DS-TYPE", title: "字号/字重/圆角/阴影刻度", scope: "script", detect: detectType },
  { id: "DS-INLINE", title: "禁止内联外观属性", scope: "script", detect: detectInlineStyle },
  { id: "DS-CSS", title: "应用层 CSS 约束", scope: "style", detect: detectCss },
  { id: "DS-WIRING", title: "样式接入", scope: "project", detect: null },
];

export const RULE_IDS = RULES.map((rule) => rule.id);

/* =============================================================================
 * 第 4 节  文件遍历
 * ========================================================================== */

function isScannableFile(absPath) {
  const base = path.basename(absPath);
  const ext = path.extname(base).toLowerCase();
  if (!SCRIPT_EXTS.has(ext) && !STYLE_EXTS.has(ext)) return false;
  for (const pattern of SKIP_FILE_PATTERNS) {
    if (pattern.test(base)) return false;
  }
  return true;
}

function walkDirectory(dir, bucket, seen) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".")) continue;
      if (SKIP_DIRS.has(entry.name)) continue;
      walkDirectory(abs, bucket, seen);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!isScannableFile(abs)) continue;
    const key = path.resolve(abs);
    if (seen.has(key)) continue;
    seen.add(key);
    bucket.push(key);
  }
}

/** 递归收集扫描根下的可扫描文件（去重、排序、跳过构建产物）。 */
export function collectScannableFiles(roots) {
  const files = [];
  const seen = new Set();
  for (const root of roots) {
    const abs = path.resolve(process.cwd(), root);
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      continue; // 根不存在：静默跳过，最终没有文件时按「未发现」处理
    }
    if (stat.isDirectory()) {
      walkDirectory(abs, files, seen);
      continue;
    }
    if (stat.isFile() && isScannableFile(abs)) {
      const key = path.resolve(abs);
      if (!seen.has(key)) {
        seen.add(key);
        files.push(key);
      }
    }
  }
  return files.sort();
}

/* =============================================================================
 * 第 5 节  单文件扫描与项目级检查
 * ========================================================================== */

function toRelative(absPath) {
  const rel = path.relative(process.cwd(), absPath);
  const shown = rel === "" ? path.basename(absPath) : rel;
  return shown.split(path.sep).join("/");
}

/** 扫描一批文件，返回每个文件的元信息与原始命中项。 */
export function scanFiles(files) {
  const results = [];
  for (const abs of files) {
    let source;
    try {
      source = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    if (source.includes("\u0000")) continue; // 二进制文件直接跳过

    const { text, code } = tokenize(source);
    const lineStarts = buildLineStarts(source);
    const sourceLines = source.split(/\r?\n/);
    const ext = path.extname(abs).toLowerCase();
    const scope = STYLE_EXTS.has(ext) ? "style" : "script";
    const ctx = { text, code, lineStarts, source, sourceLines };

    const findings = [];
    for (const rule of RULES) {
      if (rule.scope !== scope) continue;
      for (const item of rule.detect(ctx)) {
        findings.push({ rule: rule.id, index: item.index, message: item.message });
      }
    }

    results.push({
      abs,
      relPath: toRelative(abs),
      sourceLines,
      lineStarts,
      findings,
      scope,
      hasStyleEntry: text.includes(STYLE_ENTRY),
    });
  }
  return results;
}

/**
 * 取文件所属应用的键。`apps/web/...` → `apps/web`，`apps/preview/...` → `apps/preview`，
 * 其余（根 src/、自定义 --roots 目录）→ 空串，整体算作一个应用。
 *
 * 为什么要分：多个应用合在一起判，其中一个引了 styles.css 就会让另一个蒙混通过。
 */
function appKeyOf(relPath) {
  const match = /^(apps\/[^/]+)\//.exec(relPath);
  return match ? match[1] : "";
}

/** DS-WIRING：每个应用只要有脚本文件，就必须自己引入一次设计系统样式。 */
function checkStyleWiring(results) {
  const scriptsByApp = new Map();
  const wiredApps = new Set();
  for (const result of results) {
    const key = appKeyOf(result.relPath);
    if (result.hasStyleEntry) wiredApps.add(key);
    if (result.scope !== "script") continue;
    const bucket = scriptsByApp.get(key);
    if (bucket) bucket.push(result);
    else scriptsByApp.set(key, [result]);
  }

  const findings = [];
  for (const key of [...scriptsByApp.keys()].sort()) {
    if (wiredApps.has(key)) continue;
    const first = scriptsByApp.get(key)[0];
    findings.push({
      rule: "DS-WIRING",
      file: first.relPath,
      line: 1,
      column: 1,
      message:
        '未检测到设计系统样式接入：必须在应用入口引入一次 "' +
        STYLE_ENTRY +
        '"（例如 import "' +
        STYLE_ENTRY +
        '";）',
      source: truncate(first.sourceLines[0] || "", MAX_SOURCE_LINE),
    });
  }
  return findings;
}

function truncate(text, max) {
  if (text.length <= max) return text;
  return text.slice(0, max - 1) + "\u2026";
}

function compareViolations(a, b) {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  if (a.line !== b.line) return a.line - b.line;
  if (a.column !== b.column) return a.column - b.column;
  return a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0;
}

/** 汇总为最终违规列表（文件 → 行号排序，同位置同规则去重）。 */
export function buildViolations(results) {
  const collected = [];
  const seen = new Set();

  for (const result of results) {
    for (const finding of result.findings) {
      const pos = positionOf(result.lineStarts, finding.index);
      const key = [finding.rule, result.relPath, pos.line, pos.column].join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push({
        rule: finding.rule,
        file: result.relPath,
        line: pos.line,
        column: pos.column,
        message: finding.message,
        source: truncate(result.sourceLines[pos.line - 1] || "", MAX_SOURCE_LINE),
      });
    }
  }

  for (const wiring of checkStyleWiring(results)) {
    const key = [wiring.rule, wiring.file, wiring.line, wiring.column].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    collected.push(wiring);
  }

  collected.sort(compareViolations);
  return collected;
}

function countByRule(violations) {
  const counts = new Map();
  for (const violation of violations) {
    counts.set(violation.rule, (counts.get(violation.rule) || 0) + 1);
  }
  return counts;
}

function renderRuleCounts(violations) {
  const counts = countByRule(violations);
  const parts = [];
  for (const rule of RULES) {
    const count = counts.get(rule.id);
    if (count) parts.push(rule.id + " " + count + " 次");
  }
  return parts.join("，");
}

/* =============================================================================
 * 第 6 节  报告与 CLI
 * ========================================================================== */

const USAGE = [
  "设计系统遵守检测器（Flygeon Design System）",
  "",
  "用法：",
  "  node scripts/check-compliance.mjs [选项]",
  "",
  "选项：",
  "  --roots <目录>[,<目录>...]  指定扫描根（默认 apps/web、apps/preview 与 src），可传多个目录或单个文件",
  "  --json                      输出机器可读 JSON",
  "  --help                      显示本帮助",
  "",
  "退出码：0 通过（或无可扫描文件）/ 1 发现违规 / 2 参数错误",
].join("\n");

function parseArgs(argv) {
  const options = { roots: null, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      options.json = true;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--roots") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        return { error: "选项 --roots 需要一个用逗号分隔的目录列表" };
      }
      options.roots = splitRoots(value);
      i += 1;
      continue;
    }
    if (arg.startsWith("--roots=")) {
      options.roots = splitRoots(arg.slice("--roots=".length));
      continue;
    }
    return { error: '未知参数 "' + arg + '"' };
  }
  return options;
}

function splitRoots(value) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function renderText(violations, scanned) {
  const lines = [];
  for (const violation of violations) {
    lines.push(
      "✗ " +
        violation.rule +
        "  " +
        violation.file +
        ":" +
        violation.line +
        ":" +
        violation.column +
        "  " +
        violation.message
    );
    lines.push("    " + violation.source);
  }
  if (violations.length === 0) {
    lines.push("✓ 遵守检测通过（" + scanned + " 个文件）");
    return lines.join("\n") + "\n";
  }
  lines.push("");
  lines.push(
    "共扫描 " +
      scanned +
      " 个文件，发现 " +
      violations.length +
      " 处违规：" +
      renderRuleCounts(violations)
  );
  return lines.join("\n") + "\n";
}

function renderJson(violations, results) {
  const counts = {};
  for (const rule of RULES) {
    const count = countByRule(violations).get(rule.id);
    if (count) counts[rule.id] = count;
  }
  return (
    JSON.stringify(
      {
        ok: violations.length === 0,
        scanned: results.length,
        files: results.map((result) => result.relPath),
        violations,
        ruleCounts: counts,
      },
      null,
      2
    ) + "\n"
  );
}

export function main(argv) {
  const args = argv === undefined ? process.argv.slice(2) : argv;
  const options = parseArgs(args);

  if (options.error) {
    process.stderr.write("参数错误：" + options.error + "\n\n" + USAGE + "\n");
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    process.stdout.write(USAGE + "\n");
    return;
  }

  const roots = options.roots === null ? DEFAULT_ROOTS : options.roots;
  const files = roots.length > 0 ? collectScannableFiles(roots) : [];

  if (files.length === 0) {
    if (options.json) {
      process.stdout.write(
        JSON.stringify(
          { ok: true, scanned: 0, files: [], violations: [], ruleCounts: {}, message: NO_SOURCE_MESSAGE },
          null,
          2
        ) + "\n"
      );
    } else {
      process.stdout.write(NO_SOURCE_MESSAGE + "\n");
    }
    process.exitCode = 0;
    return;
  }

  const results = scanFiles(files);
  const violations = buildViolations(results);

  process.stdout.write(options.json ? renderJson(violations, results) : renderText(violations, results.length));
  process.exitCode = violations.length === 0 ? 0 : 1;
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  } catch {
    return false;
  }
})();

if (isMain) main();
