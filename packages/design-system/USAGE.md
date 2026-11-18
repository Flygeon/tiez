# Flygeon Design System (FDS) 使用指南

版本 `0.1.0` · 适用于 `@flygeon/design-system`

本文件是 FDS 的完整使用说明。所有 API、token 名与文件路径均以
`packages/design-system/src` 的实际实现为准。

---

## 目录

1. [快速开始](#快速开始)
2. [主题](#主题)
3. [字体](#字体)
4. [Token 参考](#token-参考)
5. [组件 API](#组件-api)
6. [交互手感](#交互手感)
7. [Pattern：文章卡片](#pattern文章卡片)
8. [Pattern：侧边栏](#pattern侧边栏)
9. [富文本编辑器](#富文本编辑器)
10. [定制与换品牌](#定制与换品牌)
11. [无障碍](#无障碍)
12. [常见问题](#常见问题)

---

## 快速开始

### 1. 安装

```bash
npm install @flygeon/design-system
```

消费方需自行提供 `react` 与 `react-dom`（peerDependencies，版本 `^19.0.0`）。
其余依赖随包安装。

### 2. 引入样式

在应用入口（`main.tsx` / `_app.tsx`）最顶部引入一次：

```tsx
import "@flygeon/design-system/styles.css";
```

该 CSS 内含 `@import "tailwindcss"`，因此**消费方必须安装 Tailwind CSS v4**。
若你的构建器不处理 CSS `@import`，需要配置相应的 PostCSS / Vite 插件
（Vite 使用 `@tailwindcss/vite`）。

### 3. 挂载 TooltipProvider

`Tooltip`、`DropdownMenu` 等浮层组件依赖 Radix 的 Provider：

```tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@flygeon/design-system";
import "@flygeon/design-system/styles.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TooltipProvider delayDuration={400} skipDelayDuration={100}>
      <App />
    </TooltipProvider>
  </StrictMode>,
);
```

### 4. 使用组件

```tsx
import { Button, ArticleCard, ArticleCardGrid } from "@flygeon/design-system";

export function Page() {
  return (
    <>
      <Button variant="primary" size="md">保存文档</Button>

      <ArticleCardGrid columns={3}>
        <ArticleCard
          title="OKLCH 为什么更适合做品牌色阶"
          excerpt="在 sRGB 里挑色阶，明度感知是不均匀的……"
          category="Design"
          author="林知远"
          date="2026年11月12日"
          readingTime="8 分钟"
          href="/blog/oklch"
        />
      </ArticleCardGrid>
    </>
  );
}
```

### 5. 本地预览文档站

```bash
npm run dev          # 启动 apps/docs，端口 9178
```

---

## 主题

FDS 有 **light / dark** 两套主题，共享同一组语义变量名。切换方式是在
`<html>` 上增删 `.dark` 类：

```tsx
function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  return <Button onClick={() => setDark(v => !v)}>切换主题</Button>;
}
```

主题值定义在 `fds.css` 的 `:root`（亮色）与 `.dark`（暗色）两个块中。
Tailwind 的 `dark:` 变体已通过 `@custom-variant dark (&:is(.dark *))` 注册，
因此 `dark:bg-surface` 这类写法可用。

**建议**：在 `<head>` 里加一小段内联脚本，在首屏绘制前根据
`localStorage` / `prefers-color-scheme` 设置好 `.dark`，避免闪白。

| 主题差异要点 | 亮色 | 暗色 |
|---|---|---|
| `--primary` | `#0277BD` | `#0277BD`（同一品牌色） |
| `--primary-hover` | `#0369A1` 加深 | `#0369A1` 加深 |
| `--primary-foreground` | 白 | 白 |
| 阴影 | 低不透明度黑色 | 更高不透明度黑色 |

亮暗 hover 统一加深到 `#0369A1`：配 `--primary-foreground` 为 5.78:1，
与默认态 `#0277BD` 的 4.68:1 一起满足 WCAG AA 小号正文 4.5:1。

---

## 字体

### 设计取向

参照主流社区论坛（Discourse 系）的 System UI Stack：不指定具体中文字体，
由 `system-ui` 让各操作系统调用自身最先进的原生 UI 字体。

| OS | 实际调用 |
|---|---|
| Windows 11 | Segoe UI + 微软雅黑 |
| macOS / iOS | SF Pro + 苹方 PingFang SC |
| Android | Roboto + 思源黑体 / Noto Sans CJK |
| Linux | 取决于桌面环境（Ubuntu / Cantarell 等） |

代价是**跨设备字形不完全一致**；收益是零字体请求、零版权问题、与系统 UI 观感统一。

### 三套栈

定义于 `fds.css` 的 `@theme`：

```css
--font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI",
  Roboto, Oxygen-Sans, Ubuntu, Cantarell, "Helvetica Neue", sans-serif;
--font-serif: ui-serif, Georgia, Cambria, "Times New Roman", serif;
--font-mono: "JetBrains Mono Variable", Consolas, Monaco, monospace;
```

| Token | 用途 |
|---|---|
| `font-sans` | 界面正文、标题、按钮、工具条 |
| `font-serif` | 编辑器长文正文、卡片摘要、Hero 段落 |
| `font-mono` | 代码、token 名、标签、快捷键、数字 |

**serif 同样不写死中文字体**：保留 `ui-serif → Georgia → Cambria → serif`，
中文由系统回退。这样既维持「界面无衬线 / 长文衬线」的排版层级，又与
方案「不强行指定中文字体」的原则一致。

### 自托管 JetBrains Mono

代码区需要跨设备一致，因此 mono 首选字体是随包发布的
`@fontsource-variable/jetbrains-mono`：

```css
@import "@fontsource-variable/jetbrains-mono/wght.css";
```

- 注册名是 `JetBrains Mono Variable`（**不是** `JetBrains Mono`）。
- 可变字重 `100 800`、`font-display: swap`、按 unicode-range 分片。
- 自托管，无 CDN 请求；若加载失败自动回退 `Consolas → Monaco → monospace`。

### 兼容别名

为从 Discourse 主题迁移的项目提供两个别名：

```css
--font-family: var(--font-sans);
--d-font-family--monospace: var(--font-mono);
```

---

## Token 参考

所有 token 都是 CSS custom properties，定义在 `fds.css` 的 `@theme` 中，
由 Tailwind 自动生成对应工具类（`bg-primary`、`text-muted-foreground` …）。

### 色彩（语义别名 `--color-*`）

下表省略 `--color-` 前缀：表中 `primary-strong` 即 `--color-primary-strong`，
对应 `:root` / `.dark` 里的 `--primary-strong`。本节末尾的色值表用的是带前缀的
全名。

| 分类 | Token | 用途 |
|---|---|---|
| 表面 | `background` `surface` `surface-muted` `surface-raised` `card` `popover` | 页面、面板、浮层 |
| 文字 | `foreground` `muted-foreground` `subtle-foreground` | 正文 / 次要 / 极弱提示三档 |
| 品牌 | `primary` `primary-hover` `primary-subtle` | **填充色**：按钮底、选中底、滑块填充 |
| 品牌（文字） | `primary-strong` | 文字与图标的品牌色，见下方说明 |
| 次级强调 | `accent` `accent-foreground` | 悬停行底、下拉高亮项 |
| 状态 | `success` `warning` `destructive` `info` `highlight` | 只在表达状态时使用 |
| 状态（文字） | `success-strong` `warning-strong` `destructive-strong` `info-strong` | subtle wash 上的文字色 |
| 边界 | `border` `border-strong` `input` `ring` `selection` | 分隔、焦点、选区 |
| 控件轨道 | `control-track` | Slider / Progress 未填充段 |
| 中性 | `secondary` `secondary-foreground` `muted` `code-bg` | 次级控件与代码底 |
| 浮层与占位 | `overlay` `skeleton` `skeleton-sheen` | 对话框遮罩、骨架屏底色与扫光 |
| 编辑器 | `editor-bg` `editor-foreground` `editor-caret` `editor-selection` `editor-placeholder` `editor-toolbar-bg` `editor-toolbar-border` `editor-blockquote-border` `editor-code-bg` `editor-link` | 编辑器专用 |
| 卡片 | `card-hover` `card-media` `card-border` | ArticleCard 专用 |
| 侧边栏 | `sidebar` `sidebar-foreground` `sidebar-muted` `sidebar-border` `sidebar-hover` `sidebar-active` `sidebar-active-foreground` `sidebar-accent-bar` `sidebar-unread` | Sidebar 专用，亮暗各一套 |

**`primary` 与 `primary-strong` 的分工**：`--primary` 是填充色，白字压在上面
4.68:1（hover 5.78:1）。同一个值当文字用则不达标——在暗色页面上 4.04:1、
在自家 10% wash 上 4.13:1，都低于 WCAG AA 的 4.5:1。所以链接、激活标签、
强调文字一律用 `text-primary-strong`：亮色 `oklch(0.48 0.139 245.4)`
（白底 6.40:1、muted 底 5.73:1），暗色 `oklch(0.72 0.115 245.4)`
（页面 7.91:1、raised 面 7.43:1）。

**`*-strong` 是 subtle wash 上的文字色**：`Badge`、`Banner`、`Toast` 这类
「浅色底 + 深色字」的组件，底色用 `*-subtle`，文字用对应的
`*-strong`。四个 tone 在亮色下各降一档明度，暗色下反过来提亮。

| Token | 亮色（`:root`） | 暗色（`.dark`） |
|---|---|---|
| `--success-strong` | `oklch(0.42 0.12 155)` | `oklch(0.86 0.1 155)` |
| `--warning-strong` | `oklch(0.45 0.11 72)` | `oklch(0.89 0.1 80)` |
| `--info-strong` | `oklch(0.44 0.14 240)` | `oklch(0.86 0.09 240)` |
| `--destructive-strong` | `oklch(0.44 0.19 27)` | `oklch(0.85 0.12 25)` |
| `--overlay` | `oklch(0.18 0.012 265 / 0.42)` | `oklch(0.1 0.008 265 / 0.62)` |
| `--skeleton` | `oklch(0.945 0.004 265)` | `oklch(0.245 0.008 265)` |
| `--skeleton-sheen` | `oklch(0.92 0.006 265 / 0.85)` | `oklch(0.32 0.01 265 / 0.9)` |
| `--primary-strong` | `oklch(0.48 0.139 245.4)` | `oklch(0.72 0.115 245.4)` |
| `--sidebar-muted` | `oklch(0.54 0.012 265)` | `oklch(0.6 0.012 265)` |

`--subtle-foreground` 是**仍然达到 AA** 的最浅一档文字：亮色
`oklch(0.54 0.012 265)`（白底 4.98:1、muted 底 4.53:1），暗色
`oklch(0.65 0.012 265)`（6.00:1 / 4.88:1）。原 0.64 L / 0.57 L 分别只有
3.31:1 与 3.54:1，已上调。

颜色值统一用 **OKLCH**，保证明度感知均匀；品牌锚点 `#0277BD`
（`oklch(0.551 0.139 245.4)`）以字面量保留便于核对。

### 字号刻度

| Token | 大小 | 用途 |
|---|---|---|
| `text-4xl` | 2.375rem | 页面主标题 |
| `text-3xl` | 1.875rem | H1 / 文档标题 |
| `text-2xl` | 1.5rem | H2 / 章节标题 |
| `text-xl` | 1.3125rem | H3 / 小节标题 |
| `text-lg` | 1.125rem | 强调段落 / 卡片标题 |
| `text-md` | 1rem | 编辑器正文 |
| `text-base` | 0.9375rem | 界面正文 |
| `text-sm` | 0.8125rem | 控件文字 / 表格 |
| `text-xs` | 0.75rem | 辅助说明 |
| `text-2xs` | 0.6875rem | 标签 / 快捷键 |

每个字号都带 `--line-height` 与 `--letter-spacing` 配套变量，大字号字距收紧。

### 间距 / 圆角 / 阴影 / 动效

- **间距**：`--spacing: 0.25rem`（4px 网格），与 Tailwind 默认刻度一致。
  `--spacing-sidebar: 15rem` / `--spacing-sidebar-rail: 3.25rem` 注册在同一
  `--spacing-*` 命名空间，因此 Tailwind v4 会生成 `w-sidebar` / `w-sidebar-rail`
  两个工具类（放在别的前缀下不会生成宽度类）。
- **动效**：`--duration-fast: 110ms` / `--duration-base: 180ms` /
  `--duration-slow: 320ms`，曲线 `--ease-out-quad` / `--ease-out-expo` /
  `--ease-spring`（回弹）。侧边栏动画统一引用这些 token。
- **圆角**（收紧后）：`xs 2px` · `sm 3px` · `md 4px` · `lg 6px` · `xl 8px` · `2xl 12px` · `full 9999px`。
  `--radius-card: 0px` 是卡片直角的独立开关。
- **阴影**：`shadow-2xs` → `shadow-xl` 六级，分别对应控件、卡片、编辑器容器、
  悬停容器、下拉/气泡、模态。`--shadow-lift` 是交互表面的悬停档，介于 `md` 与
  `lg` 之间（亮色 `0 2px 8px -2px oklch(0.18 0.02 265 / 0.1), 0 8px 20px -6px
  oklch(0.18 0.02 265 / 0.12)`，暗色 `0 2px 8px -2px oklch(0 0 0 / 0.55),
  0 8px 20px -6px oklch(0 0 0 / 0.6)`），由 `lift` 工具类使用。
  暗色主题会重新定义同一组变量。
- **动效**：`--duration-fast 110ms` / `--duration-base 180ms` / `--duration-slow 320ms`；
  缓动 `--ease-out-quad` / `--ease-out-expo` / `--ease-spring`。
  `prefers-reduced-motion` 下全局关闭动画。
- **交互手感**：`--press-shift: 1px`、`--press-scale: 0.97`、`--lift-shift: 2px`
  三个量只被 `press` / `press-flat` / `lift` 读取，见[交互手感](#交互手感)。

---

## 组件 API

全部导出自 `@flygeon/design-system`。组件基于 Radix primitives，
`ref` 会转发到真实 DOM 节点。小节按 `src/components/` 的目录顺序排列：
primitives（表单、动作与选择原子）→ feedback（反馈、浮层与状态面）→
data-display（卡片、表格、标签页、分隔线）。

每个组件的 props 类型随组件一起导出，命名为 `XxxProps`（如 `BadgeProps`、
`SliderProps`、`ConfirmDialogProps`、`EmptyStateProps`），可直接用于包装组件。

### `cn(...inputs)`

类名合并工具（`clsx` + `tailwind-merge`）。后者让传入的 Tailwind 类覆盖组件默认值，
因此定制样式时不需要 `!important`。

```tsx
import { cn } from "@flygeon/design-system";
cn("px-2", condition && "px-4");   // → "px-4"
```

### `Button`

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `variant` | `"primary" \| "secondary" \| "outline" \| "ghost" \| "destructive" \| "link"` | `"secondary"` | 语义变体 |
| `size` | `"xs" \| "sm" \| "md" \| "lg" \| "icon" \| "icon-sm" \| "icon-xs"` | `"sm"` | 尺寸 |
| `shape` | `"default" \| "pill"` | `"default"` | `pill` 为全圆角 |
| `asChild` | `boolean` | `false` | 改为渲染子元素（如 `<a>`） |

其余 `<button>` 原生属性透传。`buttonVariants` 也已导出，可用于非按钮元素。

```tsx
<Button variant="primary" size="md" asChild>
  <a href="/new">新建文档</a>
</Button>
```

### `Toggle`

| Prop | 类型 | 默认 |
|---|---|---|
| `variant` | `"default" \| "outline" \| "ghost"` | `"default"` |
| `size` | `"xs" \| "sm" \| "md" \| "lg"` | `"sm"` |
| `pressed` / `defaultPressed` / `onPressedChange` | Radix Toggle 原生 | — |

选中态为 `bg-primary-subtle` + `text-primary-strong`。`toggleVariants` 已导出。

### `Input`

标准 `<input>` 透传。默认态、悬停加深边框、聚焦切 primary 边框与 ring，
`aria-[invalid=true]` 显示 destructive 边框，`disabled` 降透明度。

### `Textarea`

标准 `<textarea>` 透传（`React.TextareaHTMLAttributes`）。类名与 `Input` 同一套：
`min-h-20`、`resize-y`、`border-input`/`bg-surface-raised`/`shadow-2xs`，
悬停 `border-border-strong`，聚焦切 primary 边框 + ring，按下时清掉静置阴影，
`aria-[invalid=true]:border-destructive`，`disabled` 降透明度。

```tsx
<Textarea rows={6} placeholder="摘要" aria-invalid={invalid || undefined} />
```

### `Switch`

Radix Switch 透传：`checked` / `defaultChecked` / `onCheckedChange` / `disabled`。
拇指位移用 `--ease-spring`。

### `Badge`

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `variant` | `"neutral" \| "primary" \| "success" \| "warning" \| "info" \| "destructive" \| "outline"` | `"neutral"` | 语义变体 |
| `size` | `"sm" \| "md"` | `"sm"` | `sm` 高 4、`md` 高 5 |
| `dot` | `boolean` | `false` | 前置状态圆点，颜色随 `currentColor` |

带色变体是 `*-subtle` 底 + `*-strong` 字；`outline` 为 `border-border-strong`
透明底。`badgeVariants` 已导出。

```tsx
<Badge variant="success" dot>已发布</Badge>
<Badge variant="outline" size="md">草稿</Badge>
```

### `Checkbox`

手写实现（`<button role="checkbox">`，不是原生 `<input>`），因此 `ref` 转发到
`HTMLButtonElement`。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `checked` | `boolean` | — | 受控选中态 |
| `defaultChecked` | `boolean` | `false` | 非受控初始值 |
| `onCheckedChange` | `(checked: boolean) => void` | — | 切换后的回调 |
| `indeterminate` | `boolean` | `false` | 半选态，渲染 `Minus` 图标 |

`aria-checked` 在 `indeterminate` 时为 `"mixed"`，否则为 `"true"`/`"false"`；
同时输出 `data-state="checked" | "unchecked"` 与 `data-indeterminate`，
可用 `data-[state=checked]:*` 定制。`onChange` 与 `value` 已从原生属性中剔除。

```tsx
<Checkbox defaultChecked aria-label="全选" />
<Checkbox indeterminate aria-label="部分选中" />
```

### `Slider`

手写实现（非 Radix），单 thumb 与多 thumb 共用同一套 API。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `value` | `number[]` | — | 受控值，一个元素 = 一个 thumb |
| `defaultValue` | `number[]` | `[min]` | 非受控初始值 |
| `min` | `number` | `0` | 下限 |
| `max` | `number` | `100` | 上限 |
| `step` | `number` | `1` | 步长，`<= 0` 时按 1 处理 |
| `disabled` | `boolean` | `false` | 禁用整个滑块 |
| `onValueChange` | `(value: number[]) => void` | — | 值变化回调 |
| `aria-label` | `string \| string[]` | — | 每个 thumb 的可访问名 |

`aria-label` 传字符串时所有 thumb 共用；传数组时按索引逐个命名，多 thumb 场景
必须用数组（如 `["最小值", "最大值"]`）。不传则该属性完全不输出。

键盘：`ArrowRight`/`ArrowUp` 加一个 `step`，`ArrowLeft`/`ArrowDown` 减一个
`step`，`PageUp`/`PageDown` 加减 `step * 10`，`Home` 到 `min`，`End` 到 `max`。
多 thumb 时值互不穿越，各自被相邻 thumb 夹紧；填充段只画相邻 thumb 之间。

```tsx
<Slider defaultValue={[20, 80]} aria-label={["最小值", "最大值"]} />
```

### `Segmented` / `SegmentedItem`

分段控件，`role="radiogroup"`；箭头键在移动焦点的同时切换选中项。

| Prop（`Segmented`） | 类型 | 默认 | 说明 |
|---|---|---|---|
| `value` | `string` | 必填 | 当前选中项的 `value` |
| `onValueChange` | `(value: string) => void` | 必填 | 选中回调 |
| `disabled` | `boolean` | `false` | 禁用整组 |

| Prop（`SegmentedItem`） | 类型 | 默认 | 说明 |
|---|---|---|---|
| `value` | `string` | 必填 | 该项的值，与父级 `value` 比对 |
| `disabled` | `boolean` | `false` | 禁用单项 |

`SegmentedItem` 必须渲染在 `Segmented` 内，否则抛
`SegmentedItem must be rendered inside <Segmented>.`。未选中项 `tabIndex={-1}`，
整组只占一个 Tab 位。

```tsx
const [view, setView] = useState("grid");
<Segmented value={view} onValueChange={setView}>
  <SegmentedItem value="grid">网格</SegmentedItem>
  <SegmentedItem value="list">列表</SegmentedItem>
</Segmented>
```

### `Field` / `FieldGroup` / `FieldLabel` / `FieldHint` / `FieldError`

表单字段的排版原子，全部 `forwardRef` 并透传原生属性。

| 组件 | 渲染 | 类名 |
|---|---|---|
| `Field` | `div` | `flex flex-col gap-1.5` |
| `FieldGroup` | `div` | `flex flex-col gap-4` |
| `FieldLabel` | `label` | `flex items-center gap-1.5 text-xs font-medium` |
| `FieldHint` | `p` | `text-2xs text-muted-foreground` |
| `FieldError` | `p` | `text-2xs text-destructive`，带 `role="alert"` |

`FieldGroup` 额外接受 `stagger?: boolean`（默认 `false`），为 `true` 时加
`fds-stagger`，字段逐个入场。

```tsx
<FieldGroup stagger>
  <Field>
    <FieldLabel htmlFor="email">邮箱</FieldLabel>
    <Input id="email" aria-invalid={!valid || undefined} />
    {valid ? <FieldHint>用于接收通知</FieldHint> : <FieldError>格式不正确</FieldError>}
  </Field>
</FieldGroup>
```

### `Select`

`Select` / `SelectTrigger` / `SelectValue` / `SelectContent` / `SelectItem` /
`SelectGroup` / `SelectLabel` / `SelectSeparator`。`Select`、`SelectGroup`、
`SelectValue` 分别直接复用 Radix 的 `Root`、`Group`、`Value`，其余为样式封装。

- `SelectTrigger`：`h-9` 全宽，右侧自动挂 `ChevronDown`；占位态走
  `data-[placeholder]:text-subtle-foreground`。**自身不设可访问名**，
  必须由调用方传 `aria-label`（或 `aria-labelledby`）。
- `SelectContent`：默认 `position="popper"`、`sideOffset={6}`，内部已含
  `Portal`，`max-h-72`、`min-w-[8rem]`。
- `SelectLabel`：`text-2xs` 大写加字距的组标题。
- `SelectItem`：选中时右侧出 `Check` 指示器。
- `SelectSeparator`：1px 分隔线（`-mx-1 my-1`）。

```tsx
<Select defaultValue="blog">
  <SelectTrigger aria-label="文章栏目">
    <SelectValue placeholder="选择栏目" />
  </SelectTrigger>
  <SelectContent>
    <SelectGroup>
      <SelectLabel>内容</SelectLabel>
      <SelectItem value="blog">博客</SelectItem>
      <SelectItem value="note">笔记</SelectItem>
    </SelectGroup>
    <SelectSeparator />
    <SelectItem value="draft">草稿箱</SelectItem>
  </SelectContent>
</Select>
```

### `ToolbarRoot` / `ToolbarGroup` / `ToolbarSeparator`

`ToolbarRoot` 是容器，内部用 `ToolbarGroup` 分组、`ToolbarSeparator` 分隔，基于
`@radix-ui/react-toolbar`，提供 roving focus 与键盘导航。
`ToolbarGroup` 带 `data-[state=on]` 选中态（`bg-primary-subtle` +
`text-primary-strong`）。

### `Banner`

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `variant` | `"neutral" \| "info" \| "success" \| "warning" \| "destructive"` | `"neutral"` | 语义变体 |
| `title` | `ReactNode` | — | 标题行 |
| `icon` | `ReactNode` | — | 前置图标，外层 `aria-hidden` |
| `action` | `ReactNode` | — | 右侧操作区（如按钮） |
| `onDismiss` | `() => void` | — | 传入才渲染关闭按钮 |
| `dismissLabel` | `string` | `"关闭"` | 关闭按钮的可访问名 |

`children` 是正文，渲染为 `text-xs opacity-90`。带色变体的文字用
`text-*-strong`、边框用 `border-*/30`。`bannerVariants` 已导出。

```tsx
<Banner variant="warning" title="配额即将用尽" onDismiss={() => setOpen(false)}>
  本月剩余 3 次导出。
</Banner>
```

### `Progress`

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `value` | `number` | — | 当前进度；`indeterminate` 时不参与 |
| `max` | `number` | `100` | 上限 |
| `indeterminate` | `boolean` | `false` | 不确定态，扫光动画 |
| `size` | `"sm" \| "md"` | `"md"` | 轨道高度 4px / 6px |

根节点 `role="progressbar"`，带 `aria-valuemin`、`aria-valuemax`；
`indeterminate` 为 `true` 时 `aria-valuenow` 不输出。轨道底色是
`control-track`（不是 `surface-muted`，后者与面板仅 1.03–1.10:1）。

```tsx
<Progress value={62} />
<Progress indeterminate size="sm" />
```

### `Spinner`

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `size` | `"sm" \| "md" \| "lg"` | `"md"` | 14px / 16px / 24px |
| `label` | `string` | `"加载中"` | `aria-label` 内容 |

根节点 `role="status"`，内部 SVG `aria-hidden`。

### `Skeleton`

`React.HTMLAttributes<HTMLDivElement>` 透传。默认 `h-4 w-full rounded-sm`，
底色 `skeleton`，内层叠一条 `aria-hidden` 的 `skeleton-sheen` 扫光。
尺寸与形状全部靠 `className` 覆盖。

```tsx
<Skeleton className="h-6 w-40" />
```

### `EmptyState`

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `title` | `ReactNode` | 必填 | 主文案 |
| `icon` | `ReactNode` | — | 圆形图标槽，外层 `aria-hidden` |
| `action` | `ReactNode` | — | 底部操作区 |

容器为虚线边框 + `surface-raised` 底，居中排布。

### `Dialog`

`Dialog` / `DialogTrigger` / `DialogContent` / `DialogHeader` / `DialogTitle` /
`DialogDescription` / `DialogFooter` / `DialogClose` / `DialogOverlay` /
`DialogPortal`，基于 `@radix-ui/react-dialog`。

`DialogContent` **自身已含 `DialogPortal` 与 `DialogOverlay`**，不要再包一层。
定位用 `fixed inset-0 m-auto h-fit`（而不是 `-translate-*`）：开门动画占用
`transform`，用位移居中会被动画覆盖。默认 `max-w-lg`、`max-h-[calc(100dvh-2rem)]`、
可纵向滚动，右上角自带关闭按钮（`sr-only` 文案「关闭」）。

| 组件 | 类名要点 |
|---|---|
| `DialogOverlay` | `fixed inset-0 z-50 bg-overlay`，进出场 `fade-in` / `fade-out` |
| `DialogContent` | `rounded-lg border border-border bg-popover p-5 shadow-xl` |
| `DialogHeader` | `flex flex-col gap-1.5 pr-6` |
| `DialogTitle` | `text-base font-semibold tracking-tight` |
| `DialogDescription` | `text-xs text-muted-foreground` |
| `DialogFooter` | `mt-5 flex flex-wrap items-center justify-end gap-2` |

`DialogTitle` 是 Radix `Title`，缺省时屏幕阅读器会丢标题；`DialogDescription`
同理用于 `aria-describedby`。

```tsx
<Dialog open={open} onOpenChange={setOpen}>
  <DialogTrigger asChild>
    <Button variant="secondary">重命名</Button>
  </DialogTrigger>
  <DialogContent>
    <DialogHeader>
      <DialogTitle>重命名文档</DialogTitle>
      <DialogDescription>标题会立即生效。</DialogDescription>
    </DialogHeader>
    <Input aria-label="文档标题" defaultValue={draft} />
    <DialogFooter>
      <DialogClose asChild>
        <Button variant="ghost">取消</Button>
      </DialogClose>
      <Button variant="primary">保存</Button>
    </DialogFooter>
  </DialogContent>
</Dialog>
```

### `ConfirmDialog`

`Dialog` 的确认场景封装：标题、可选描述、取消/确认两个按钮。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `open` | `boolean` | 必填 | 受控开合 |
| `onOpenChange` | `(open: boolean) => void` | 必填 | 开合回调 |
| `title` | `ReactNode` | 必填 | 标题 |
| `description` | `ReactNode` | — | 描述 |
| `confirmLabel` | `string` | `"确认"` | 确认按钮文字 |
| `cancelLabel` | `string` | `"取消"` | 取消按钮文字 |
| `tone` | `"default" \| "destructive"` | `"default"` | `destructive` 时确认按钮切 destructive 变体 |
| `loading` | `boolean` | `false` | 为 `true` 时禁用确认按钮 |
| `onConfirm` | `() => void` | 必填 | 确认回调 |

取消按钮是 `DialogClose asChild` + `Button variant="secondary"`，点击即关闭。

```tsx
<ConfirmDialog
  open={open}
  onOpenChange={setOpen}
  title="删除这篇文档？"
  description="删除后不可恢复。"
  tone="destructive"
  confirmLabel="删除"
  onConfirm={handleDelete}
/>
```

### `ToastProvider` / `useToast`

`ToastProvider` 包裹应用（可嵌套在 `TooltipProvider` 内层），`useToast()`
取出 `toast()` 方法。`aria-live="polite"`。

`ToastProvider` 的 `position` 决定堆叠停靠的边：

| `position` | 落点 | 用途 |
|---|---|---|
| `"bottom-right"`（默认） | 视口右下角，从右侧滑入 | 常规通知 |
| `"top-center"` | 内容区顶部居中（`top-[4.5rem]`，避开 `h-14` 的粘性头部），从上落下 | 右下角已被主操作占用的界面 |

入场方向由 CSS 变量分轴驱动：右下用 `--fds-enter-x`，顶部居中用 `--fds-enter-y`，两者共用同一组 keyframes。

`ToastOptions`：

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `title` | `ReactNode` | 必填 | 主文案 |
| `description` | `ReactNode` | — | 次要说明 |
| `variant` | `"default" \| "success" \| "warning" \| "destructive"` | `"default"` | 只影响左侧 2px 色条 |
| `duration` | `number` | `4000` | 毫秒；到点自动关闭 |

`toast()` 返回该条 toast 的 `id`（字符串）。每条都带关闭按钮。`useToast()`
必须在 `ToastProvider` 内调用，否则抛 `useToast must be used within a ToastProvider`。

```tsx
function SaveButton() {
  const { toast } = useToast();
  return (
    <Button
      variant="primary"
      onClick={() => toast({ title: "已保存", variant: "success", duration: 3000 })}
    >
      保存
    </Button>
  );
}
```

### `Tooltip`

`TooltipProvider` / `Tooltip` / `TooltipTrigger` / `TooltipContent`。
`TooltipContent` 接受 `sideOffset`（默认 6）。**必须在应用根部挂 Provider**。

`Tooltip` 的 `openOnClick`（默认 `false`）让气泡也能由点击打开。

为什么需要它：Radix 在 `pointerdown` 和 `click` 上都会关闭气泡，并把触发器标记为「指针按下了」，使随后的 focus 也不再打开。结果是点击触发器让气泡消失，且指针不离开就一直不重现；触摸设备没有 hover，气泡永远出不来。开启后 root 改为受控：点击切换开合，悬停照旧；点击关闭后指针仍停在触发器上，因此在 `pointerleave` 之前会抑制悬停重开。

```tsx
<Tooltip openOnClick>
  <TooltipTrigger asChild>
    <Button variant="outline">点击打开</Button>
  </TooltipTrigger>
  <TooltipContent>说明</TooltipContent>
</Tooltip>
```

### `DropdownMenu`

导出 `DropdownMenu`、`DropdownMenuTrigger`、`DropdownMenuGroup`、
`DropdownMenuContent`、`DropdownMenuItem`、`DropdownMenuCheckboxItem`、
`DropdownMenuRadioGroup`、`DropdownMenuRadioItem`、`DropdownMenuLabel`、
`DropdownMenuSeparator`、`DropdownMenuShortcut`。

`DropdownMenuContent` 默认 `sideOffset={5}`，内部已含 `Portal`。两类带状态项：

| 组件 | 说明 |
|---|---|
| `DropdownMenuCheckboxItem` | 多选，左侧 `Check` 指示器，`checked` / `onCheckedChange` 由 Radix 提供 |
| `DropdownMenuRadioGroup` + `DropdownMenuRadioItem` | 单选，`RadioGroup` 上给 `value` / `onValueChange`，每项给 `value`；指示器是 `Dot` |

```tsx
<DropdownMenu>
  <DropdownMenuTrigger asChild>
    <Button variant="ghost" size="icon">⋯</Button>
  </DropdownMenuTrigger>
  <DropdownMenuContent align="end">
    <DropdownMenuLabel>视图</DropdownMenuLabel>
    <DropdownMenuRadioGroup value={view} onValueChange={setView}>
      <DropdownMenuRadioItem value="grid">网格</DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="list">列表</DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
    <DropdownMenuSeparator />
    <DropdownMenuCheckboxItem checked={dense} onCheckedChange={setDense}>
      紧凑模式
    </DropdownMenuCheckboxItem>
  </DropdownMenuContent>
</DropdownMenu>
```

### `Popover`

`Popover` / `PopoverTrigger` / `PopoverAnchor` / `PopoverContent`（默认
`align="center"`、`sideOffset={6}`、宽 `w-72`）。

### `Card`

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `interactive` | `boolean` | `false` | 整卡可点：加 `cursor-pointer` 与 `lift`，悬停升级边框/底色 |
| `stagger` | `boolean` | `false` | 直接子元素逐个入场（`fds-stagger`） |

基类 `rounded-card border border-card-border bg-card`。配套结构组件：

| 组件 | 渲染 | 类名 |
|---|---|---|
| `CardMedia` | `div` | `aspect-video overflow-hidden bg-card-media`，内部 `img` 自动 `object-cover` |
| `CardHeader` | `div` | `flex flex-col gap-1 p-4` |
| `CardTitle` | `h3` | `text-sm font-semibold tracking-tight` |
| `CardContent` | `div` | `px-4 pb-4 text-sm text-muted-foreground` |
| `CardFooter` | `div` | `flex items-center gap-2 border-t px-4 py-2.5` |

```tsx
<Card interactive>
  <CardMedia>
    <img src="/cover.jpg" alt="" />
  </CardMedia>
  <CardHeader>
    <CardTitle>OKLCH 色阶</CardTitle>
  </CardHeader>
  <CardContent>摘要文字。</CardContent>
  <CardFooter>
    <Button size="sm" variant="secondary">阅读</Button>
  </CardFooter>
</Card>
```

### `Table`

`Table` / `TableHeader` / `TableBody` / `TableFooter` / `TableRow` /
`TableHead` / `TableCell` / `TableCaption`。`Table` 外层自带
`overflow-x-auto` 容器，`table` 为 `w-full text-sm`。

| 组件 | 关键 Prop / 行为 |
|---|---|
| `TableBody` | `stagger?: boolean`（默认 `false`），为 `true` 时行逐个入场 |
| `TableRow` | 传了 `onClick` 时自动改用 `press-flat cursor-pointer`（可点样式）；不传则用 `transition-colors` |
| `TableHead` | `h-9 px-3` 左对齐、`font-mono text-2xs` 大写加字距、`text-subtle-foreground` |
| `TableCell` | `px-3 py-2.5 align-middle text-foreground` |
| `TableCaption` | `mt-3 text-xs text-muted-foreground` |
| `TableFooter` | `border-t bg-surface-muted font-medium` |

```tsx
<Table>
  <TableHeader>
    <TableRow>
      <TableHead>标题</TableHead>
      <TableHead>状态</TableHead>
    </TableRow>
  </TableHeader>
  <TableBody stagger>
    {rows.map((row) => (
      <TableRow key={row.id} onClick={() => open(row.id)}>
        <TableCell>{row.title}</TableCell>
        <TableCell><Badge variant="success">已发布</Badge></TableCell>
      </TableRow>
    ))}
  </TableBody>
</Table>
```

### `Tabs`

`Tabs` / `TabsList` / `TabsTrigger` / `TabsContent`，基于
`@radix-ui/react-tabs`。`TabsList` 是带下边线的横向条，`TabsTrigger` 的选中
下划线由 `after:` 伪元素画（`data-[state=active]:after:bg-primary`），
`TabsContent` 默认 `mt-4`。

```tsx
<Tabs defaultValue="articles">
  <TabsList>
    <TabsTrigger value="articles">文章</TabsTrigger>
    <TabsTrigger value="drafts">草稿</TabsTrigger>
  </TabsList>
  <TabsContent value="articles">…</TabsContent>
  <TabsContent value="drafts">…</TabsContent>
</Tabs>
```

### `Separator`

| Prop | 类型 | 默认 |
|---|---|---|
| `orientation` | `"horizontal" \| "vertical"` | `"horizontal"` |
| `decorative` | `boolean` | `true` |

### `Avatar` / `AvatarStack`

基于 `@radix-ui/react-avatar`，图片加载失败自动落到首字母回退，回退不是
错误态而是一等公民。名字是唯一的可访问名：根节点带 `role="img"` 与
`aria-label`，首字母本身对读屏是噪声，因此回退节点被标为装饰。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `src` | `string` | — | 图片地址；省略则直接渲染回退 |
| `name` | `string` | `""` | 可访问名，同时是首字母来源 |
| `alt` | `string` | `name` | 图片 alt |
| `fallbackDelay` | `number` | `0` | 回退延迟（毫秒），慢网络下避免闪一下 |
| `size` | `"2xs" | "xs" | "sm" | "md" | "lg" | "xl"` | `"sm"` | 24 / 28 / 32 / 40 / 56 / 80px |
| `shape` | `"circle" | "square"` | `"circle"` | 圆形读作人，方形读作分类 |
| `tone` | `"neutral" | "primary" | "success" | "warning" | "info" | "destructive"` | `"neutral"` | 回退底色，走 `*-subtle` / `*-strong` 配对 |

首字母规则：有空格取前两词首字母；无空格的 CJK 名字取首字，其余取前
两位大写。`avatarVariants` 已导出。

`AvatarStack` 把多个头像叠成一排，溢出收成 `+N`：

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `max` | `number` | `4` | 最多显示几张脸 |
| `size` | 同 `Avatar` | `"xs"` | 统一尺寸，会传给每个子头像 |
| `ringClassName` | `string` | `"ring-background"` | 分隔环颜色，应与所在表面一致 |

重叠用负 `margin-inline` 而不是绝对定位，这样栈的宽度、flex 排布和读屏
顺序都仍然正确。子元素只接受 `Avatar`。

```tsx
<Avatar name="林知远" size="md" tone="primary" />
<Avatar name="Ada Lovelace" size="sm" />

<AvatarStack max={3}>
  <Avatar name="林知远" size="2xs" />
  <Avatar name="周衍" size="2xs" />
  <Avatar name="苏晚" size="2xs" />
  <Avatar name="陈默" size="2xs" />
</AvatarStack>
```

### `Breadcrumb`

语义结构是 `nav > ol > li`，`nav` 自带 `aria-label="面包屑"`。

| 组件 | 渲染 | 说明 |
|---|---|---|
| `Breadcrumb` | `nav` | 根 |
| `BreadcrumbList` | `ol` | `flex` 行，默认 `text-xs text-muted-foreground` |
| `BreadcrumbItem` | `li` | 单个层级 |
| `BreadcrumbLink` | `a` | 可点层级，`asChild` 时走 `Slot` |
| `BreadcrumbPage` | `span` | 当前页，带 `aria-current="page"` |
| `BreadcrumbSeparator` | `li` | `role="presentation"`，默认 `ChevronRight`，可传子元素替换 |
| `BreadcrumbEllipsis` | `li` | 中间省略号，带 `sr-only` 的「更多」 |

```tsx
<Breadcrumb>
  <BreadcrumbList>
    <BreadcrumbItem>
      <BreadcrumbLink href="/topics">全部主题</BreadcrumbLink>
    </BreadcrumbItem>
    <BreadcrumbSeparator />
    <BreadcrumbItem>
      <BreadcrumbLink href="/c/eng">工程实践</BreadcrumbLink>
    </BreadcrumbItem>
    <BreadcrumbSeparator />
    <BreadcrumbItem>
      <BreadcrumbPage>主题 4821</BreadcrumbPage>
    </BreadcrumbItem>
  </BreadcrumbList>
</Breadcrumb>
```

### `Pagination`

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `page` | `number` | — | 当前页，从 1 开始 |
| `total` | `number` | — | 总页数；`< 1` 时整体不渲染 |
| `onPageChange` | `(page: number) => void` | — | 翻页回调 |
| `siblings` | `number` | `1` | 当前页两侧各显示几个 |
| `hideArrows` | `boolean` | `false` | 隐藏上一页 / 下一页 |

可见窗口由组件算，不由调用方拼：`1 … 4 5 [6] 7 8 … 40`。总页数不超过
`siblings * 2 + 5` 时全部平铺（比 `1 … 4 5 6 … 9` 更好扫）。当前页是
`bg-primary-subtle` + `text-primary-strong` 并带 `aria-current="page"`；
两端箭头在端点 `disabled`。`page` 传超界值会被夹到 `[1, total]`。

```tsx
<Pagination page={page} total={40} onPageChange={setPage} />
```

### `Reaction`

一条可切换、带计数的反馈，与 `Badge`、`Button` 是两回事：它有
`aria-pressed` 状态、有计数、计数按千分位缩写。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `icon` | `ReactNode` | — | 计数前的图标 |
| `count` | `number` | — | 当前计数 |
| `pressed` | `boolean` | `false` | 当前用户是否已反馈 |
| `onPressedChange` | `(pressed: boolean) => void` | — | 切换回调 |
| `hideCount` | `boolean` | `false` | 只显示图标 |
| `variant` | `"default" | "filled" | "ghost"` | `"default"` | 静止态外观 |
| `size` | `"xs" | "sm" | "md"` | `"sm"` | 高 6 / 7 / 8 |

按下态用 `primary-subtle` 底 + `primary-strong` 字，不用 `primary` 实底：
一行反馈不该和页面上唯一的主按钮抢注意力。计数在 `<1000` 时原样显示，
之后按 `1.2k` / `12k` 缩写，字体是等宽 `tabular-nums`，数字变化时不跳动。
`reactionVariants` 已导出。

`ReactionGroup` 是换行容器，`gap` 取 `"sm" | "md"`。

```tsx
<ReactionGroup>
  <Reaction icon={<ThumbsUp />} count={24} pressed onPressedChange={() => {}} />
  <Reaction icon={<Bookmark />} count={8} variant="ghost" />
</ReactionGroup>
```

### `RelativeTime`

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `value` | `Date | string | number` | — | 要描述的瞬间 |
| `locale` | `string` | 浏览器 | BCP 47，如 `"zh-CN"` |
| `live` | `boolean` | `true` | 是否按定时器重渲染；归档页可关 |

文案交给 `Intl.RelativeTimeFormat`（`numeric: "auto"`），不维护手写词表；
机器可读时间在 `<time dateTime>` 上，绝对时间放 `title` 而不是 Tooltip——
移动端没有悬停，也省掉一层 Provider。

刷新节奏随年龄拉长：一分钟内 1s，一小时内 30s，一天内 5min，再往上
1h。一个列表里几十个时间戳不会各自每秒重渲染。

```tsx
<RelativeTime value={topic.createdAt} />
<RelativeTime value="2026-11-14T08:12:00+08:00" locale="zh-CN" live={false} />
```

### `Mention`

行内提及一个人。必须留在行内：它继承所在段落的行高，不引入自己的行盒，
所以不是 `Badge` 也不是普通的 `Link`。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `handle` | `string` | — | 不带 `@` 的账号名 |
| `name` | `string` | `handle` | 显示名 |
| `resolved` | `boolean` | `true` | `false` 表示账号已注销，渲染删除线文本 |
| `href` | `string` | — | 省略则渲染不可交互的 `span` |

未解析的提及仍是可读文本，不是错误态，所以样式差别刻意做得很小。

`MentionSuggestionList` / `MentionSuggestionItem` 是 @ 自动补全的展示层：
列表吃 `activeIndex`，条目吃 `active`，并同步到 `aria-selected`，键盘
高亮与读屏播报保持一致。键盘事件和浮层定位留给输入框，这样用
`Popover` 和用自绘浮层的实现视觉一致。

```tsx
<p>
  这个问题 <Mention handle="zhouyan" name="周衍" href="/u/zhouyan" /> 上周遇到过。
</p>
```

### `WikiLink`

`[[双向链接]]`。与 `Mention` 分开是因为语义不同：一个指向人，一个指向
文档；用同一个组件会把这层区别对读屏和扫读的人一起抹掉。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `href` | `string` | — | 目标主题或条目；省略则渲染 `span` |
| `missing` | `boolean` | `false` | 目标尚不存在，用虚线底纹 |
| `unread` | `boolean` | `false` | 目标有更新，尾随一个小圆点 |

「缺失」是一等状态：在 wiki 里链到还不存在的页面正是页面诞生的方式，
它必须看起来是有意为之，而不是坏链。

```tsx
<WikiLink href="/wiki/gin-index">GIN 索引</WikiLink>
<WikiLink missing>待写的迁移复盘</WikiLink>
```

### `InfiniteScroll`

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `onLoadMore` | `() => void` | — | 哨兵进入视口时触发 |
| `done` | `boolean` | `false` | 没有了；停止观察并改渲染 `children` |
| `loading` | `boolean` | `false` | 请求中，抑制重复触发并显示转圈 |
| `rootMargin` | `string` | `"320px"` | 提前多少距离触发 |
| `children` | `ReactNode` | — | `done` 时的文案，如「没有更多了」 |

用 `IntersectionObserver` 而不是 `scroll` 监听：滚动事件每帧都触发，页面
上多挂几个就会卡；观察者只报告真正重要的那一次穿越。回调存在 `ref` 里，
因此传内联箭头函数也不会每次渲染都重建观察者。

```tsx
<InfiniteScroll
  onLoadMore={loadNext}
  loading={isLoading}
  done={hasMore === false}
>
  没有更多了
</InfiniteScroll>
```

---

## 交互手感

`src/styles/fds.css` 里有一层共享的手感工具类，组件内部大量使用；业务代码可以直接挂，
保证与设计系统内的按压、悬停行为一致。

### 工具类

| 类名 | 效果 | 用途 |
|---|---|---|
| `press` | 按下时 `translateY(var(--press-shift))` + `scale(var(--press-scale))` | 独立按钮、卡片等可点面 |
| `press-flat` | 按下时只 `scale(var(--press-scale))`，不位移 | 轨道内控件（滑块 thumb、段控、下拉项），位移会导致轨道抖动 |
| `lift` | 悬停时 `translateY(calc(var(--lift-shift) * -1))` 并升级为 `--shadow-lift`；按下回落到 0 位移 + `--shadow-2xs` | 需要「浮起」的卡片、整卡链接 |

三者都只对 `:active:not(:disabled):not([data-disabled])` 生效（`lift` 的抬起是
`:hover`，回落是 `:active`），禁用态自动失效。

配套 token：

| Token | 亮色 | 暗色 | 说明 |
|---|---|---|---|
| `--press-shift` | `1px` | `1px` | 按下位移量 |
| `--press-scale` | `0.97` | `0.97` | 按下缩放比例 |
| `--lift-shift` | `2px` | `2px` | 悬停抬起高度 |
| `--shadow-lift` | `0 2px 8px -2px oklch(0.18 0.02 265 / 0.1), 0 8px 20px -6px oklch(0.18 0.02 265 / 0.12)` | `0 2px 8px -2px oklch(0 0 0 / 0.55), 0 8px 20px -6px oklch(0 0 0 / 0.6)` | 抬起时的阴影 |

```tsx
<button className="press rounded-md border border-border bg-surface-raised px-3 py-1.5 text-sm">
  自定义按钮
</button>

<div className="press">按下位移 + 缩放</div>
<div className="press-flat">只缩放</div>
<a className="lift block rounded-card border border-card-border bg-card p-4">整卡链接</a>
```

### 不要和其他 `transition-*` 同时写

`press` / `press-flat` / `lift` **自带 `transition-property`**（前者含
`transform, background-color, border-color, color, box-shadow`，`press-flat` 另加
`opacity`，`lift` 含 `transform, box-shadow, border-color, background-color`）。
它们和 `transition-colors` / `transition-opacity` 都在 `@layer utilities`、特异性也
相同，权重完全一致，最终谁生效取决于构建后 CSS 的**源码顺序**。

因此同一元素上再写 `transition-colors`，会把 `press` 的
`transform` 过渡一并覆盖掉——按下时缩放是瞬时的，回弹也是瞬时的，
看上去像「动画丢了」。

```tsx
// 不要这样写：transition-colors 会覆盖 press 的 transform 过渡
<button className="press ... transition-colors hover:bg-surface-muted" />

// 这样写：只留 press，悬停变色靠 hover: 前缀，过渡由 press 自带的那份负责
<button className="press ... hover:bg-surface-muted" />
```

同理，`ArticleCard` 整卡是 `lift`，其源码注释也标注了「不要在后加 `transition-*`」。

### 编排：`.fds-stagger`

`.fds-stagger > *` 让直接子元素逐个入场：`fds-stagger-in` 动画（从
`translateY(0.375rem)` + `opacity: 0` 到归位），延迟按 `nth-child` 递增
40ms（0 / 40 / 80 / … / 400ms），**第 12 项起统一 440ms**，即最多错开到 12 项。
`prefers-reduced-motion: reduce` 下动画整体归零。

已暴露 `stagger` 开关的组件：`FieldGroup`、`Card`、`TableBody`、`ArticleCardGrid`。
其余场景直接给容器加类名：

```tsx
<ul className="fds-stagger flex flex-col gap-2">
  <li>第一项</li>
  <li>第二项</li>
</ul>
```

> 侧边栏用的是另一套 `.fds-sidebar-stagger`（见「Pattern：侧边栏」），两者不要互换。

---

## Pattern：文章卡片

`ArticleCard` 是 FDS 的第一个场景组件，完全由 token 组装，不含本地色值或本地圆角。

### Props

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `title` | `string` | 必填 | 标题 |
| `excerpt` | `string` | — | 摘要，2–3 行最佳 |
| `category` | `string` | — | 分类标签 |
| `author` | `string` | — | 作者 |
| `date` | `string` | — | 可读日期 |
| `readingTime` | `string` | — | 阅读时长 |
| `image` | `string` | — | 封面 URL；不传则纯文字卡 |
| `imageAlt` | `string` | `title` | 封面 alt |
| `layout` | `"vertical" \| "horizontal" \| "compact"` | `"vertical"` | 布局 |
| `feature` | `boolean` | `false` | 头条：16:9 封面 + 大标题 |
| `href` | `string` | `"#"` | 链接 |

其余 `<a>` 原生属性透传，`ref` 转发到 `<a>`。

### 形态

| 形态 | 用法 |
|---|---|
| Vertical | 博客列表默认，封面 3:2，摘要三行截断 |
| Feature | 首页头条，封面 16:9，标题 `text-xl` |
| Horizontal | 归档列表 / 搜索结果，左图右文 |
| Compact | 侧栏，无封面，摘要两行截断 |
| Text-only | 省略 `image`，媒体区自动收起 |

`ArticleCardGrid` 是响应式容器：

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `columns` | `1 \| 2 \| 3 \| 4` | `3` | 2 列起按断点折行：`grid-cols-1 sm:grid-cols-2`，3 列加 `lg:grid-cols-3`，4 列加 `lg:grid-cols-4` |
| `stagger` | `boolean` | `false` | 子卡片逐个入场（`fds-stagger`） |

整卡是 `lift` 的悬停面，不要再给它或卡片加 `transition-*`（见「交互手感」）。

> **直角**：卡片圆角由 `--radius-card: 0px` 控制，组件用 `rounded-card`。
> 改这一个变量即可改掉所有卡片的角。

---

## Pattern：侧边栏

`Sidebar` 是可收起的应用外壳导航（社区论坛常见形态），与 `ArticleCard` 一样
完全由 token 组装：壳底色、悬停、选中底、左侧强调条、未读圆点与两个宽度都有
专属变量。组件是**纯展示 + 受控状态**的，折叠、选中项、分组展开都由消费方
持有，因此可接任意路由。

### 导出清单

`Sidebar`、`SidebarHeader`、`SidebarToggle`、`SidebarBrand`、
`SidebarContent`、`SidebarGroup`、`SidebarGroupLabel`、
`SidebarGroupContent`、`SidebarItem`、`SidebarFooter`、
`SidebarSeparator`，以及类型 `SidebarProps`、`SidebarToggleProps`、
`SidebarGroupLabelProps`、`SidebarItemProps`。

### 最小可用示例

```tsx
import { useState } from "react";
import {
  Sidebar, SidebarHeader, SidebarToggle, SidebarBrand,
  SidebarContent, SidebarGroup, SidebarGroupLabel,
  SidebarGroupContent, SidebarItem, SidebarFooter, Button,
} from "@flygeon/design-system";
import { Hash, MessageSquare, MessageCircle } from "lucide-react";

const items = [
  { label: "话题", icon: Hash, unread: true },
  { label: "我的消息", icon: MessageSquare, badge: "3" },
];

export function Shell() {
  const [collapsed, setCollapsed] = useState(false);
  const [active, setActive] = useState("话题");
  const [open, setOpen] = useState(true);

  return (
    <div className="flex h-screen">
      <Sidebar collapsed={collapsed}>
        <SidebarHeader>
          <SidebarToggle collapsed={collapsed} onClick={() => setCollapsed(v => !v)} />
          <SidebarBrand>FDS</SidebarBrand>
        </SidebarHeader>

        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel open={open} onOpenChange={setOpen}>
              导航
            </SidebarGroupLabel>
            <SidebarGroupContent open={open}>
              {items.map((it) => (
                <SidebarItem
                  key={it.label}
                  href="#"
                  onClick={(e) => { e.preventDefault(); setActive(it.label); }}
                  icon={<it.icon aria-hidden />}
                  active={active === it.label}
                  badge={it.badge}
                  unread={it.unread}
                >
                  {it.label}
                </SidebarItem>
              ))}
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter>
          <Button variant="outline" size="sm" className="w-full">
            <MessageCircle className="size-4" />
            聊天
          </Button>
        </SidebarFooter>
      </Sidebar>

      <main className="min-w-0 flex-1 overflow-auto">主内容区</main>
    </div>
  );
}
```

> 布局要点：`Sidebar` 用 `w-sidebar` / `w-sidebar-rail` 加
> `transition-[width]`，主内容区用 `min-w-0 flex-1` 才能被正确挤压，
> 否则长内容会把侧边栏顶宽。

### 组件 API

| 组件 | 关键 Props | 说明 |
|---|---|---|
| `Sidebar` | `collapsed?: boolean`、`railWidth?: string` | 根 `<aside>`，`aria-label="主导航"`；`collapsed` 通过 context 下发给所有子组件。`railWidth` 是 CSS 长度，覆盖默认 `3.25rem` |
| `SidebarHeader` | `<div>` 透传 | 固定 `h-14`，放 toggle 与品牌 |
| `SidebarToggle` | `collapsed?: boolean` | 收起/展开图标切换，自带 `aria-label` 与 `aria-expanded` |
| `SidebarBrand` | `<div>` 透传 | `collapsed` 时自动 `sr-only`，保留可访问名称 |
| `SidebarContent` | `<div>` 透传 | 可滚动主体，带 `scrollbar-thin` |
| `SidebarGroup` | `<div>` 透传 | 分组容器 |
| `SidebarGroupLabel` | `open?: boolean`、`onOpenChange?: (open: boolean) => void`、`action?: ReactNode` | 传 `open` 才是可折叠分组（带旋转 chevron 与 `aria-expanded`）；`action` 是悬停时显现的尾部动作，如编辑铅笔；收起态渲染成分隔线 |
| `SidebarGroupContent` | `open?: boolean`（默认 `true`） | 通过 `hidden` 隐藏，不卸载 DOM |
| `SidebarItem` | `icon?`、`active?`、`badge?`、`unread?`、`iconColor?: string` + `<a>` 透传 | 见下表 |
| `SidebarFooter` | `<div>` 透传 | 固定底部，带顶边线 |
| `SidebarSeparator` | `<div>` 透传 | 分组间细线，`role="separator"` |

#### SidebarItem 状态

| Prop | 效果 |
|---|---|
| `active` | 品牌蓝底 `bg-sidebar-active`、左侧强调条、`text-sidebar-active-foreground`、`aria-current="page"` |
| `unread` | 右侧蓝色小圆点 `bg-sidebar-unread`；图标条模式下移到右上角 |
| `badge` | 右对齐计数 / 快捷键，等宽小字（如 `"3"`、`"⌘K"`） |
| `iconColor` | 数据驱动的图标色，消费方按类别数据传入，**不写死在包内**；选中态忽略它 |
| `icon` | 任意 `ReactNode`，通常传 `<Hash />` 这类 lucide 图标 |

收起态（`collapsed`）下所有文字标签隐藏、条目居中、`title` 属性取自
children 字符串，未读圆点改为绝对定位到右上角。建议在此模式下用
`Tooltip` 包裹 `SidebarItem` 补回文字提示（文档站示例即如此）。

### 图标条（collapsed）的适配规则

图标条只有 `--spacing-sidebar-rail`（默认 `3.25rem`，两侧各留 `0.5rem`
内边距后内容宽约 35px）那么宽，横向空间不足以承载任何并列元素。组件内建
三条规则，消费方不必自己处理：

| 元素 | 图标条下的行为 | 原因 |
|---|---|---|
| `badge`（计数 / 快捷键） | 隐藏 | 与图标同一横向轨道，会直接压在图标上 |
| `SidebarGroupContent` | 忽略 `open`，始终可见 | 图标条没有空间放展开控件，若跟随 `open` 折叠会留下孤立的细线 |
| `SidebarGroupLabel` | 降级为 `h-px` 的空占位 | 文字放不下；这里**不画线**，分组分隔交给作者显式写 `<SidebarSeparator>`，两边都画会叠出两条相隔数像素的 hairline |

自己写的页脚按钮组也要跟着适配：图标条宽度排不下「标签 + 多个图标」的
横排，应改为纵向堆叠（文档站的示例底部工具条即用
`collapsed ? "flex-col items-center" : "items-center"` 切换，并把皮肤切换
按钮收成一个图标）。

### 侧边栏 token

`fds.css` 的 `@theme` 把下列语义名注册成 Tailwind 工具类：

```css
--color-sidebar: var(--sidebar);
--color-sidebar-foreground: var(--sidebar-foreground);
--color-sidebar-muted: var(--sidebar-muted);
--color-sidebar-border: var(--sidebar-border);
--color-sidebar-hover: var(--sidebar-hover);
--color-sidebar-active: var(--sidebar-active);
--color-sidebar-active-foreground: var(--sidebar-active-foreground);
--color-sidebar-accent-bar: var(--sidebar-accent-bar);
--color-sidebar-unread: var(--sidebar-unread);
--spacing-sidebar: 15rem;
--spacing-sidebar-rail: 3.25rem;
```

实际色值在 `:root`（亮色）与 `.dark`（暗色）各写一份。品牌蓝只用于
`--sidebar-active` / `--sidebar-active-foreground` / `--sidebar-accent-bar` /
`--sidebar-unread`，其余是中性的凹陷表面。换品牌时改这两组变量即可，
组件文件不用动。

### 动效（transform / opacity）

侧边栏的动效全部走 `transform` 与 `opacity`，不触发布局抖动；由
`<aside data-collapsed>` 驱动，无需额外 JS，分组从 `hidden` 重新显示时
CSS 动画会自动重放。动效时长与曲线沿用 `--duration-*` / `--ease-*` token。

| 触发 | 效果 |
|---|---|
| 首次挂载 | 整栏 `translateX(-100%) → 0` 淡入滑入（`--duration-slow` + `--ease-out-expo`） |
| 分组展开 | 条目按 `nth-child` 依次 `translateX(-0.625rem)` 淡入，stagger 80→520ms |
| 收起为图标条 | 文字标签 / 品牌 / badge `translateX(-0.625rem)` 滑出并淡出，图标居中保持 |
| 展开 | 上述元素滑回（常驻 DOM，靠 CSS 过渡而非卸载） |
| toggle 图标 | 两个 glyph 交叉 `rotate(90deg) scale(0.4)` 淡出 / 淡入 |
| 选中项 | 左侧强调条 `scaleY(0 → 1)` 从中心展开 |
| 切换菜单项 | **一条共享高亮**在条目之间滑动（`transform` + 宽高过渡，`--duration-base` + `--ease-out-expo`），不是各自硬切底色 |
| 图标条未读点 | `scale(0 → 1)` 弹入右上角（`--ease-spring`） |

> 容器宽度仍用 `transition-[width]` 过渡——用 `transform: scaleX()` 代替会
> 把文字与图标一起拉伸变形，所以保留 width 过渡来正确挤压主内容区。

实现集中在 `fds.css` 的 `@keyframes fds-sidebar-*` 与
`@layer components` 里的 `.fds-sidebar-*` 规则；组件只挂类名。

### 选中高亮为什么是一条而不是每项一个

`SidebarItem` 自己不画选中底色，只通过 context 把 DOM 节点交给根组件；
根组件用一条 `<span class="fds-sidebar-indicator">` 绝对定位到当前选中项上。
切换时只改这条 span 的 `transform/width/height`，于是它从旧条目**滑**到新条目，
而不是旧底色消失、新底色出现的硬切。位置是命令式测量的（`getBoundingClientRect`），
因为滚动、窗口缩放、折叠都会改变它，这些都不该触发 React 重渲染。

- 首个动画帧后才加 `--ready` 类，否则指示条会从左上角飞入。
- 监听 `resize` / 侧边栏内 `scroll`（capture 模式，含嵌套滚动区）/
  容器 `ResizeObserver`，以及 `animationend`、`transitionend`——
  入场 stagger 会让条目先偏移再落位，不重测就会算错位置。
- 收起成图标条时指示条淡出（图标条只保留左侧强调条）。
系统开启「减少动态效果」时，`@media (prefers-reduced-motion: reduce)`
会关掉全部 animation/transition，但**保留收起后的最终布局**（标签仍是
隐藏态），不会把内容卡在半路。消费方无需额外配置。

---

### 与整站导航的关系

FDS 的 `Sidebar` 是**可复用的 pattern**，不是文档站自己的导航。文档站在
「Sidebar」章节里用一个 mock 页面演示它与主内容区的挤压关系，整站仍用顶部
header。若要把文档站整体改成左侧导航，直接在 `App.tsx` 里把 `SidebarShowcase`
的壳提上去即可，组件无需改动。

---

## 富文本编辑器

### 基本用法

```tsx
import { useState } from "react";
import type { Editor } from "@tiptap/react";
import { RichTextEditor } from "@flygeon/design-system";

export function Composer() {
  const [editor, setEditor] = useState<Editor | null>(null);
  return (
    <RichTextEditor
      onReady={setEditor}
      placeholder="开始写作……"
      className="min-h-[34rem]"
    />
  );
}
```

### RichTextEditorProps

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `content` | `string` | 内置示例 HTML | 初始 HTML；挂载后为非受控 |
| `placeholder` | `string` | `"开始写作，或者输入 / 唤起命令……"` | 空编辑器占位符，同时是 `ariaLabel` 的回退值 |
| `ariaLabel` | `string` | `placeholder` | contenteditable 的可访问名 |
| `className` | `string` | — | 容器类名 |
| `onReady` | `(editor: Editor) => void` | — | 拿到实例以保存 / 聚焦 / 导出 |
| `editable` | `boolean` | `true` | `false` 时隐藏工具条并降透明度 |

`defaultContent` 只在 `src/components/editor/rich-text-editor.tsx` 模块内导出，
**不在包入口 `src/index.ts` 的导出清单里**，因此不能
`import { defaultContent } from "@flygeon/design-system"`；需要这份示例 HTML 时
自行复制。

### 扩展清单

| 扩展 | 配置 |
|---|---|
| `StarterKit` | heading 级别 `[1,2,3,4]`；`link: { openOnClick: false, autolink: true, linkOnPaste: true }` |
| `Placeholder` | 使用 `placeholder` prop |
| `TextAlign` | 作用于 `heading` 与 `paragraph` |
| `Highlight` | `multicolor: false` |

> TipTap 3 的 `StarterKit` 已内置 `Link` 与 `Underline`，
> 通过 `StarterKit.configure({ link, underline })` 配置，**不要重复注册**，
> 否则会出现扩展冲突警告。

### 工具条能力

工具条由 `EditorToolbar` 渲染（`RichTextEditor` 内部已包含；也可以单独使用），
唯一 prop 是 `editor: Editor | null`，为 `null` 时渲染骨架占位。

撤销/重做、段落样式（正文/H1/H2/H3）、加粗、斜体、下划线、删除线、高亮、
行内代码、链接（Popover 内编辑/移除）、无序/有序列表、引用、代码块、分割线、
四种对齐、清除格式。全部带 Tooltip 与快捷键提示，工具条按钮可 Tab 聚焦。

### 编辑器排版

`.fds-prose` 作用域内的样式全部走语义 token：正文 `--font-serif`、
标题 `--font-sans`、引用边线 `--editor-blockquote-border`、
代码底 `--editor-code-bg`、链接 `--editor-link`。作用域限定在
`.fds-prose`，不会污染应用其他区域。占位符通过
`p.is-editor-empty:first-child::before` 与 `data-placeholder` 实现。

### 依赖说明

编辑器需要 `@tiptap/react`、`@tiptap/pm`、`@tiptap/starter-kit`、
`@tiptap/extension-placeholder`、`@tiptap/extension-text-align`、
`@tiptap/extension-highlight`。这些**不包含**在设计系统包的
`dependencies` 中，由消费方安装（文档站 `@flygeon/docs` 已声明）。

---

## 定制与换品牌

### 覆盖单个 token

在应用自己的 CSS 中、于 `styles.css` **之后**引入覆盖：

```css
:root {
  --primary: #7c3aed;
  --primary-hover: #6d28d9;
  --radius-card: 6px;
}
.dark {
  --primary: #a78bfa;
  --primary-hover: #c4b5fd;
}
```

因组件只引用语义名，改一处即可全站生效，无需改组件代码。

### 换一整套品牌色

替换 `fds.css` 中 `:root` 与 `.dark` 两个块的变量值。注意同步更新
**主色派生链**（否则会出现蓝按钮配紫焦点环）：

`--primary-subtle`、`--accent`、`--accent-foreground`、`--ring`、
`--selection`、`--editor-caret`、`--editor-selection`、
`--editor-blockquote-border`、`--editor-link`、
`--sidebar-active`、`--sidebar-active-foreground`、
`--sidebar-accent-bar`、`--sidebar-unread`。

换算：可用 `oklch()` 或任意 hex → OKLCH 工具得到品牌色的
`oklch(L C H)`，再按同一 H 派生各透明度变体。

### 覆盖组件类名

```tsx
<Button className="rounded-full px-6">         {/* tailwind-merge 会覆盖默认 px */}
```

---

## 无障碍

- 所有浮层与交互组件基于 Radix primitives，自带 ARIA 属性、焦点管理与键盘导航。
- 全局 `:focus-visible` 使用 `--ring`，`outline-offset: 2px`。
- 主色按钮文字对比度默认 4.68:1、hover 5.78:1，均达 WCAG AA 4.5:1。
- 组件统一 `disabled:opacity-*` + `pointer-events-none`。
- `prefers-reduced-motion: reduce` 时全局关闭动画与过渡。
- `Separator decorative` 默认 `true`，避免向屏幕阅读器重复播报。
- 文章卡片整体为 `<a>`，封面 `img` 有 alt（默认取 title），装饰性图标
  `aria-hidden`。
- 侧边栏收起为图标条时文字标签用 `sr-only` 保留给屏幕阅读器，条目带
  `title`，建议配 `Tooltip`；折叠分组有 `aria-expanded`，选中项有
  `aria-current="page"`。
- 编辑器工具条按钮带 `aria-label`，可 Tab 聚焦。

> **对比度（已修正）**：品牌锚点由 `#0284C7` 改为 `#0277BD`
> （`oklch(0.551 0.139 245.4)`）。白字 `--primary-foreground` 在默认态
> 为 4.68:1、亮/暗 hover `#0369A1` 为 5.78:1，均达到 WCAG AA 小号正文
> 4.5:1；原暗色 hover `#0EA5E9` 仅 2.70:1，已一并移除。

### 需要调用方补的可访问名

这三个组件的可访问名**无法由组件自己推断**，必须由使用方传入，否则控件在
无障碍树上是未命名的。

| 组件 | 补什么 | 类型 | 说明 |
|---|---|---|---|
| `Slider` | `aria-label` | `string \| string[]` | 传字符串时所有 thumb 共用；多 thumb（如区间）必须传数组按索引逐个命名，例如 `aria-label={["最小值", "最大值"]}` |
| `RichTextEditor` | `ariaLabel` | `string` | contenteditable 的可访问名；不传时**回退到 `placeholder`** |
| `Select` | `SelectTrigger` 上的 `aria-label` | `string` | `SelectTrigger` 是 combobox，可见文本显示的是**当前值**，不能当作控件名称，所以名称与值要分开：`<SelectTrigger aria-label="文章栏目">` |

`Slider` 内部对每个 thumb 输出 `role="slider"` + `aria-valuemin` / `aria-valuemax` /
`aria-valuenow` + `aria-orientation="horizontal"`；`aria-label` 为 `undefined` 时
该属性完全不输出（不写空串），这样审计工具仍能把这些 thumb 报成未命名控件。
`RichTextEditor` 的 `ariaLabel` 落在 contenteditable 的 `aria-label` 上，
默认取 `placeholder`——`role="textbox"` 的 contenteditable 自身没有可被借用的
文本，所以必须显式给一个。

### 自动化检查

仓库根目录提供 `npm run test:a11y`（实现为 `scripts/a11y.mjs`），用 axe-core
在 headless Chrome 里跑亮色、暗色两轮，只把 violations 判为失败（incomplete
仅报告），报告写到 `tests/a11y/report.json`，默认访问
`http://127.0.0.1:9178/` 上的文档站。

当前亮暗两轮均为 **0 violations**。`.github/workflows/ci.yml` 在 typecheck 与
build 之后运行这一步（job 名为 `typecheck, build, a11y`）。

---

## 常见问题

**Q：卡片排版塌成竖条 / 文字被挤成一条？**
A：Tailwind 没扫描到包内源码。确认 `styles.css` 中的
`@source "../**/*.{ts,tsx}";` 未被移除；若你把包复制到了别的目录，
需要调整这个相对路径使其指向包内 `src`。

**Q：侧边栏收起后宽度没变 / `w-sidebar` 不生效？**
A：宽度变量必须放在 `--spacing-*` 命名空间（`--spacing-sidebar`、
`--spacing-sidebar-rail`）。Tailwind v4 只为这个命名空间生成 `w-*` 工具类，
写成 `--sidebar-width` 不会生成任何类。

**Q：样式全丢了 / `@import "tailwindcss"` 报错？**
A：需要 Tailwind v4 且构建器能处理 CSS `@import`。Vite 项目请装
`@tailwindcss/vite` 并加入 plugins。

**Q：代码字体没变成 JetBrains Mono？**
A：确认 `@fontsource-variable/jetbrains-mono` 已随包安装，且 CSS 中
family 名是 `JetBrains Mono Variable`（带 "Variable"）。自托管字体由
浏览器按需加载，`font-display: swap` 会有短暂回退。

**Q：中文显示和 macOS 上不一样？**
A：这是 System UI Stack 的预期行为——各 OS 调用自己的原生字体。
若要求像素级一致，需改为自托管中文字体并子集化。

**Q：dev server 报 `Blocked request. This host is not allowed`？**
A：Vite 的 host 校验。在 `vite.config.ts` 的 `server.allowedHosts`
加入你的穿透域名（文档站已配置 `dev.flygeon.top`）。

**Q：包名可以写成 `@FDS/design-system` 吗？**
A：不能。npm scope 强制小写，实际包名是 `@flygeon/design-system`；
品牌展示名仍为 **Flygeon Design System (FDS)**。

---

## 相关文件

| 文件 | 作用 |
|---|---|
| `packages/design-system/src/styles/fds.css` | 唯一真源：token、主题、交互手感、编辑器排版 |
| `packages/design-system/src/index.ts` | 导出清单 |
| `packages/design-system/package.json` | 依赖与 exports 映射 |
| `packages/design-system/src/components/patterns/sidebar.tsx` | Sidebar 组件族 |
| `apps/docs/src/components/showcase/sidebar.tsx` | 侧边栏交互展示（含 mock 主内容区） |
| `apps/docs/src/App.tsx` | 文档站页面 |
| `apps/docs/vite.config.ts` | alias、端口、allowedHosts |
| `scripts/a11y.mjs` | axe-core 无障碍检查（亮暗两轮） |
| `.github/workflows/ci.yml` | typecheck、build、a11y |
