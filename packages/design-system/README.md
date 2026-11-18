# @flygeon/design-system

**Flygeon Design System (FDS)** — 品牌级设计系统：语义 token、Radix primitives、
文章卡片与应用外壳侧边栏两个 pattern，以及一个 TipTap 富文本编辑器外壳。

组件按 `primitives` / `feedback` / `data-display` / `patterns` / `editor` 五个目录组织。

## 安装

```bash
npm install @flygeon/design-system
```

Peer dependencies（需由消费方提供）：

```json
{
  "react": "^19.0.0",
  "react-dom": "^19.0.0"
}
```

所需的 Radix primitives、`class-variance-authority`、`clsx`、`tailwind-merge`、
`lucide-react` 与自托管字体 `@fontsource-variable/jetbrains-mono` 均作为本包的
`dependencies` 随包安装，无需消费方重复声明。

## 两行接入

```tsx
// 应用入口，只需一次
import "@flygeon/design-system/styles.css";
import { TooltipProvider } from "@flygeon/design-system";
```

样式表必须引入：所有语义 token、light/dark 主题值、`.fds-prose` 编辑器排版规则都在其中。
组件本身不注入任何样式。

## 技术前提

| 项 | 要求 | 原因 |
|---|---|---|
| Tailwind CSS | **v4** | token 用 `@theme` / `@custom-variant` / `@source` 定义 |
| React | 19 | primitives 的 `ref` 与 `asChild` 行为 |
| 构建器 | Vite（推荐）/ 任何能处理 CSS `@import` 的工具 | `styles.css` 内含 `@import "tailwindcss"` 与字体包 CSS |

### Tailwind 内容扫描（重要）

`styles.css` 内已声明：

```css
@source "../**/*.{ts,tsx}";
```

Tailwind v4 的自动内容检测以**消费方应用根目录**为基准，而设计系统包通常位于
`node_modules` 或 sibling workspace，不在扫描范围内。这条指令让 Tailwind 扫描包内
源码，否则只在包里用到的工具类（`flex-col`、`min-w-0`、`aspect-[3/2]` 等）不会
生成，卡片会塌成竖条。这条保证随包发布，消费方无需在自己的配置里补。

## 分层

```text
Tokens       语义变量（CSS custom properties）     styles/fds.css
   ↓
Primitives   表单、动作与选择原子                  components/primitives/*
Feedback     反馈、浮层与状态面                    components/feedback/*
Data display 结构化内容（卡片 / 表格 / 标签页）     components/data-display/*
   ↓
Patterns     由 primitives + token 组装的场景组件   components/patterns/*
   ↓
Shell/Editor 侧边栏外壳 + TipTap 编辑器            components/patterns/sidebar.tsx, components/editor/*
```

五个目录与文档站的栏目一一对应：`primitives/` 12 个文件、`feedback/` 11 个、
`data-display/` 4 个、`patterns/` 2 个、`editor/` 2 个。

组件只引用**语义名**（`bg-primary`、`text-muted-foreground`），不写具体色值。

## 完整文档

- [使用指南](./USAGE.md) — 安装、主题、token 表、每个组件的 API 与示例、编辑器、定制与迁移
- [文档站](../../apps/docs) — 可交互的展示页（`npm run dev`）

## 目录

```text
src/
├── index.ts                          单一导出入口
├── lib/utils.ts                      cn() 类名合并
├── styles/fds.css                    token + 主题 + 交互手感 + 编辑器排版（唯一真源）
└── components/
    ├── primitives/
    │   ├── button.tsx                Button / buttonVariants
    │   ├── toggle.tsx                Toggle / toggleVariants
    │   ├── input.tsx                 Input
    │   ├── textarea.tsx              Textarea
    │   ├── switch.tsx                Switch
    │   ├── badge.tsx                 Badge / badgeVariants
    │   ├── checkbox.tsx              Checkbox
    │   ├── slider.tsx                Slider
    │   ├── segmented.tsx             Segmented / SegmentedItem
    │   ├── field.tsx                 Field / FieldGroup / FieldLabel / FieldHint / FieldError
    │   ├── select.tsx                Select 组件族
    │   ├── toolbar.tsx               ToolbarRoot / ToolbarGroup / ToolbarSeparator
    │   ├── avatar.tsx                Avatar / AvatarStack / avatarVariants
    │   ├── reaction.tsx              Reaction / ReactionGroup / reactionVariants
    │   ├── mention.tsx               Mention / MentionSuggestionList / MentionSuggestionItem
    │   ├── wiki-link.tsx             WikiLink
    │   └── infinite-scroll.tsx       InfiniteScroll
    ├── feedback/
    │   ├── banner.tsx                Banner / bannerVariants
    │   ├── progress.tsx              Progress
    │   ├── spinner.tsx               Spinner
    │   ├── skeleton.tsx              Skeleton
    │   ├── empty.tsx                 EmptyState
    │   ├── dialog.tsx                Dialog 组件族
    │   ├── confirm.tsx               ConfirmDialog
    │   ├── toast.tsx                 ToastProvider / useToast
    │   ├── tooltip.tsx               Tooltip 组件族
    │   ├── dropdown-menu.tsx         DropdownMenu 组件族
    │   └── popover.tsx               Popover 组件族
    ├── data-display/
    │   ├── card.tsx                  Card / CardMedia / CardHeader / CardTitle / CardContent / CardFooter
    │   ├── table.tsx                 Table / TableBody / TableRow / TableHead / TableCell / TableHeader / TableFooter / TableCaption
    │   ├── tabs.tsx                  Tabs / TabsList / TabsTrigger / TabsContent
    │   ├── separator.tsx             Separator
    │   ├── breadcrumb.tsx            Breadcrumb 组件族
    │   ├── pagination.tsx            Pagination
    │   └── relative-time.tsx         RelativeTime
    ├── patterns/
    │   ├── article-card.tsx          ArticleCard / ArticleCardGrid
    │   └── sidebar.tsx               Sidebar 组件族（应用外壳导航）
    └── editor/
        ├── rich-text-editor.tsx      RichTextEditor
        └── editor-toolbar.tsx        EditorToolbar
```

## 品牌与原色

| 语义 | 亮色 | 暗色 |
|---|---|---|
| `--primary` | `#0277BD` | `#0277BD` |
| `--primary-hover` | `#0369A1`（加深） | `#0369A1`（加深） |

派生 tints 使用其 OKLCH 等值 `oklch(0.551 0.139 245.4)`。白字
`--primary-foreground` 配主色为 4.68:1、配 hover 为 5.78:1，均达 WCAG AA 4.5:1。
卡片为直角，由 `--radius-card: 0px` 统一控制。侧边栏拥有独立的一组
`--sidebar-*` 语义色与 `--spacing-sidebar` / `--spacing-sidebar-rail` 宽度 token，
亮暗主题各定义一份；换品牌时改这里，组件文件不用动。侧边栏动效全部走
`transform` / `opacity`（入场滑入、分组 stagger、标签滑出、选中条展开、
未读点弹入），由 `data-collapsed` 驱动并支持 `prefers-reduced-motion`。

## 字体

采用 System UI Stack 思路：不写死中文字体，由 `system-ui`
让各操作系统调用自身原生 UI 字体；代码区自托管 `JetBrains Mono Variable` 保证一致。

详见 [使用指南 · 字体](./USAGE.md#字体)。
