# Tiez 规格说明

> 状态：**M0–M5 全部里程碑已实现并验收**；第 12、13 节的决策已全部落地（P-07 于 2026-11-14 补齐）。
> 读者：实现者与项目决策者。每条「待定」都标了 `D-xx`，拍板后才有下文。
> 第 12 节是早期八项决策，第 13.6 节是 M5 的六项（D-09 ~ D-14，均已实现）。

---

## 0. 一句话

一个中文技术社区论坛：以主题与回复为核心，检索、通知、治理三条线支撑它长期运转，界面的每一个像素都来自 `@flygeon/design-system`。

---

## 1. 目标与非目标

### 1.1 第一版要交付的

对应能力清单 `C-01` 到 `C-07` 中的 **core** 六项：

| 编号 | 能力 | 第一版做到什么程度 |
|------|------|-------------------|
| C-01 | 主题与回复的完整生命周期 | 发帖、回复、引用、两层楼中楼、最佳答案、锁定、置顶、精华、软删除 |
| C-02 | 身份、角色与信任等级 | 注册登录、四种角色、权限矩阵、信任等级按行为累积 |
| C-03 | 检索 | 标题 / 正文 / 标签三档加权，中文分词，高亮片段，筛选 |
| C-04 | 通知与订阅 | 四类事件进收件箱，订阅四档，已读粒度到事件 |
| C-05 | 审核与治理 | 举报队列、隐藏、禁言、审计日志、处置回告 |
| C-07 | 编辑器与内容安全 | 富文本写作、服务端 sanitize、代码块服务端高亮、图片独立上传 |

### 1.2 第一版明确不做的

| 编号 | 能力 | 什么时候做 |
|------|------|-----------|
| C-06 | 知识沉淀（条目 / 双链） | 第二阶段，等论坛有内容之后 |
| C-08 | 实时更新 | 第二阶段，第一版用轮询与手动刷新 |
| C-09 | 社区健康度度量 | 第二阶段，依赖至少四周的数据 |
| C-10 | 对外接口与嵌入 | 第三阶段 |
| C-11 | 数据导入导出 | 第三阶段，等真的有站要迁 |
| C-12 | 语言与时区 | 时间处理在第一版就做对（存 UTC），多语言界面推后 |

### 1.3 硬约束（项目开发准则，不是建议）

- **UI 只有设计系统这一个来源**（准则十、十五）。`apps/web` 里出现任何非设计系统的组件、图标、字体、图片、样式资源，都算不通过。
- **每次写完跑 `npm run check`**（准则十一），退出码必须是 0。
- **缺组件就停手上报**（准则十五），不许临时拼一个顶着。
- **成熟格式用库解析**（准则十三），**不许用脚本改代码**（准则十四）。

---

## 2. 用户与权限

### 2.1 角色

| 角色 | 说明 | 怎么得到 |
|------|------|---------|
| `member` | 普通成员 | 注册即为成员 |
| `veteran` | 资深成员，可整理标签、可标记最佳答案（他人主题） | 信任等级达到 3 或由维护者授予 |
| `moderator` | 维护者，可处置举报、隐藏内容、禁言 | 管理员授予 |
| `admin` | 管理员，可改角色、改板块、看审计日志全量 | 初始化时写入 |

**实现**：角色在库里就是四个**内置权限组**——`permission_groups` 里 `is_builtin = true`、`role` 分别绑定四个角色的四行，权限键清单可编辑，但行不能删、slug 不能改。`users.role` 决定谁是主组，`permission_group_members` 决定附加组，`admin_privilege_grants` 决定单独授予；最终权限是三者并集（`listGrants` 一处合并）。管理员组必须保留 `admin:privileges` 与 `admin:users`，否则没人能改回来、也没人能进成员页。

### 2.2 信任等级

按行为累积，不人工授予。等级决定「能做什么」，角色决定「能管谁」。

| 等级 | 门槛 | 解锁 |
|------|------|------|
| 0 | 注册 | 发主题、发回复、点赞 |
| 1 | 发 5 帖或收 3 个赞 | 上传图片、编辑自己的帖子（无时限） |
| 2 | 发 25 帖、收 15 个赞、注册满 7 天 | 创建标签、举报、编辑自己的帖子（无痕迹限制） |
| 3 | 发 100 帖、收 60 个赞、注册满 30 天 | 整理标签、把他人主题标为已解决 |

> 等级计算函数是纯函数，输入是统计行 `(post_count, received_likes, created_at, flags)`，输出是 0–3。它必须可单测，不允许散落在各处判断。

**实现**：`apps/api/src/modules/user/trust.ts` 的 `computeTrustLevel` 是纯函数，`refreshTrustLevel` 负责读统计并写回。只在发主题、发回复、被点赞（含取消）之后调用一次，不在每个请求上算。写回是**单调的**：算出来的值低于当前等级时不写 —— 统计随时会变小（取消一个赞、隐藏一条楼层），等级是身份而不是积分。到达 3 级时同一条 update 把 `member` 升成 `veteran`。

### 2.3 权限矩阵

`✓` 允许，`△` 仅限自己或自己主题内，`—` 不允许。

| 动作 | member | veteran | moderator | admin |
|------|:------:|:-------:|:---------:|:-----:|
| 发主题 / 回复 | ✓ | ✓ | ✓ | ✓ |
| 编辑帖子 | △ | △ | ✓ | ✓ |
| 删除自己的帖子 | ✓ | ✓ | ✓ | ✓ |
| 删除主题（软删除） | △（自己的） | △（自己的） | ✓ | ✓ |
| 标记最佳答案 | △（自己的主题） | ✓ | ✓ | ✓ |
| 锁定 / 置顶 / 精华 | — | — | ✓ | ✓ |
| 隐藏他人内容 | — | — | ✓ | ✓ |
| 禁言 | — | — | ✓ | ✓ |
| 处置举报 | — | — | ✓ | ✓ |
| 改角色 | — | — | — | ✓ |
| 看审计日志 | — | — | ✓ | ✓ |
| 改板块结构 | — | — | — | ✓ |
| 整理标签 | — | — | — | ✓ |
| 改站点设置 | — | — | — | ✓ |
| 授予后台权限 | — | — | — | ✓ |

> 上表是**默认**形状：每个角色背后是一行可编辑的内置权限组，管理员改组权限就等于改这张表。除此之外还能把其中**单项**授予别人（直接授予，或塞进一个新建的组）：`admin:users`（成员与角色、头衔）、`admin:boards`（板块）、`admin:tags`（标签整理）、`admin:settings`（站点设置）、`admin:privileges`（权限授予与权限组）。被授予者在 `/api/auth/me` 的 `capabilities` 里看到对应的 `admin:*` 键（任一后台键都会带出 `admin_access`，否则看不到后台入口），除此之外不多拿任何治理权限。
>
> 判定点全部走 `hasGrant`，不再看角色：`moderate` 管治理台与板块维护、`entry.write` 管条目编辑、`admin:*` 管对应后台分区。删账号是唯一例外，仍只认 `role = admin`。

> 上表按**角色**填。除角色之外还有一层「板块版主」：`board_moderators` 一行 = 某人 + 某个板块，让普通成员在该板块内拥有锁主题、改他人标题、隐藏楼层这几项权力。它是**加法**——`moderator` 与 `admin` 照旧全站有效，只是非维护者可以多拿一个板块。判定集中在 `apps/api/src/modules/moderation/scope.ts` 的 `canModerateBoard(user, boardId)`。举报队列、禁言、删账号仍然只认全站维护者：举报没有板块归属，账号级动作也不该由某个板块的人决定。

> **判定只在服务端发生。** 前端拿到的 `capabilities: string[]` 只用来决定按钮显不显示，不用来做安全判断。

### 2.4 头衔

头衔是**标签，不是权限**：只影响显示，不参与任何判定。表在 `titles`，`users.title_id` 指向它（`on delete set null`）。三个门槛 `min_posts` / `min_likes` / `min_days` 是**与**关系，0 表示不要求；`priority` 只决定自动挑哪一个，不参与解锁。

- 自动 = 已解锁里 `priority` 最高的那个；用户可在已解锁清单里手选，`titleId: null` 回到自动；选没解锁的返回 422。
- 刷新点与信任等级相同（`refreshTrustLevel`）。与等级不同，头衔**会回落**：调高门槛后够不着的人当场回到自动头衔——它是标签，不是积分。
- 展示位：主题列表作者、楼层作者、主题详情作者块、个人主页、`PATCH /users/me` 响应。`GET /users/me/titles` 只返回已解锁的，避免点了才知道不行。
- 后台「头衔」页签（`admin:users`）可增删改；每次改动清 30 秒进程内缓存。种子五档：新人 / 常客 / 活跃成员 / 资深成员 / 元老。

---

## 3. 仓库结构

```
Tiez/
├── spec.md                       本文
├── package.json                  workspaces: packages/*, apps/*
├── scripts/check-compliance.mjs  遵守检测（零依赖）
├── tests/                        检测器自测（node --test）
├── packages/
│   └── design-system/            唯一 UI 来源
└── apps/
    ├── preview/                  设计预览（只读，已完成）
    ├── web/                      论坛前端          ← 新增
    └── api/                      论坛服务端        ← 新增
```

> 项目内部的开发准则文件（AGENTS.md）与开发日志不随本仓库发布，本文里提到的「准则 N」均指那份文档的条目。

### 3.1 apps/web

```
apps/web/
├── index.html
├── vite.config.ts
├── tsconfig.json
├── package.json
└── src/
    ├── main.tsx                  TooltipProvider + styles.css + ToastProvider
    ├── router.tsx                路由表
    ├── shell/                    外壳：Sidebar + 顶栏 + rail 插槽
    ├── screens/                  一屏一个文件
    ├── features/                 按领域切分的数据层（threads / posts / users / notifications）
    └── lib/                      请求封装、格式化、表单校验
```

### 3.2 apps/api

```
apps/api/
├── package.json
├── tsconfig.json
└── src/
    ├── server.ts                 启动、插件注册
    ├── db/
    │   ├── schema.ts             Drizzle 表定义
    │   ├── migrations/           可审的 SQL 迁移
    │   └── client.ts
    ├── modules/                  board / thread / post / user / notify / search / moderation
    │   ├── routes.ts             HTTP 路由
    │   ├── service.ts            业务逻辑（纯函数优先）
    │   └── repo.ts               SQL 访问
    ├── lib/                      鉴权、限流、sanitize、分词、错误
    └── jobs/                     定时任务（邮件摘要、清理）
```

> 服务端不放任何 UI 代码，前端不放任何 SQL。两者的唯一接口是第 6 节的 HTTP 契约。

---

## 4. 技术选型

> **版本策略**：spec 不写死版本号。实现时对每个包先跑 `npm view <pkg> version`，把结果记进 `package.json` 并锁定在 `package-lock.json`。原因见准则五——猜版本号没有依据。

### 4.1 前端

| 层次 | 选择 | 为什么是它 |
|------|------|-----------|
| 框架 | **Preact 11** | 你定的。体积是 React 的十分之一，DOM 行为足够；设计系统的 peerDependency 是 React，靠 `preact/compat` 别名满足 |
| 兼容层 | `preact/compat` | 把 `react` / `react-dom` / `react/jsx-runtime` 全部别名到 Preact。Radix 依赖 `forwardRef`、`useLayoutEffect`、合成事件，compat 覆盖这些；**M0 第一步就是实测它到底能不能跑起来** |
| 构建 | Vite | 与 `apps/preview`、源项目一致；alias 到设计系统源码，Tailwind 才能看见包内类 |
| 样式 | Tailwind v4 + `fds.css` | 设计系统自带，不额外引入任何 CSS 方案 |
| 路由 | `preact-iso` | Preact 官方一体式方案（路由 + 预渲染 + 懒加载），无 React 依赖。**不用 React Router**——它自己 import `react`，在 Preact 下是第二个 React 实例 |
| 数据 | `@tanstack/preact-query` | TanStack Query 的官方 Preact 版本（同一套 API，换包名即可）。自己写缓存与失效是重造轮子（准则十二） |
| 表单 | 受控组件 + Zod | Preact 生态没有 React Hook Form 的等价物，也不该为了表单引一个 React 库；受控 `useState` 加服务端返回的 `fieldErrors` 足够，省掉一层只有半边能用的抽象 |
| 状态 | 不引入全局 store | 服务端状态归 Query，UI 状态归 URL 与组件局部。引入 Redux 只会多一套真相 |

### 4.2 服务端

| 层次 | 选择 | 为什么是它 |
|------|------|-----------|
| 运行时 | Node 24 LTS | 与仓库其余部分一致 |
| HTTP | Fastify | 成熟、schema 驱动、插件体系清晰；不用手写路由分发 |
| 数据库 | PostgreSQL 16 | 需要 `tsvector`、`pg_trgm`、`jsonb`、生成列 |
| 访问层 | Drizzle ORM + drizzle-kit | schema 即 TypeScript、迁移是可读 SQL，diff 可审；Prisma 的二进制引擎在容器里多一层不可控 |
| 校验 | Zod | 前端复用同一份 schema |
| 鉴权 | 自建 session（httpOnly cookie + `sessions` 表） | 论坛是单体，不需要 OAuth 服务商；session 落库才能「踢下线」 |
| 密码 | `@node-rs/argon2` | Argon2id，Rust 绑定，比纯 JS 实现快且稳 |
| 富文本 | TipTap（设计系统已依赖） | 设计系统的 `RichTextEditor` 就是它；服务端不需要再跑一遍编辑器 |
| HTML 清洗 | `sanitize-html` | 成熟白名单清洗，不手写正则 |
| 中文分词 | `@node-rs/jieba` | Rust 绑定；`nodejieba` 需本地编译，CI 里容易挂 |
| 代码高亮 | `shiki` | 服务端高亮，产出纯 HTML；不引前端高亮库 |
| 邮件 | `nodemailer` + 开发期 mailpit | 摘要按天聚合 |
| 限流 | `@fastify/rate-limit` | 官方插件 |
| 日志 | `pino`（Fastify 默认） | 结构化日志，无需额外引入 |

### 4.3 明确不引入

| 不引入 | 理由 |
|--------|------|
| 任何 UI 组件库（antd / MUI / shadcn / Radix 直接使用） | 准则十 |
| 任何图标库（react-icons / heroicons） | 图标只有 `lucide-react` |
| dayjs / moment / date-fns | 相对时间用设计系统的 `RelativeTime`，绝对时间用 `Intl.DateTimeFormat` |
| axios | 原生 `fetch` 足够，多一层封装没有收益 |
| lodash | 现代 JS 已覆盖绝大部分；真要用的单引一个函数而不是整包 |
| Redux / Zustand / Jotai | 见 4.1「状态」一行 |
| 任何 CSS-in-JS | 样式只有 `fds.css` 的 token |

---

## 5. 数据模型

### 5.1 枚举

```sql
create type user_role      as enum ('member', 'veteran', 'moderator', 'admin');
create type thread_status  as enum ('open', 'locked', 'archived');
create type post_state     as enum ('visible', 'hidden', 'deleted');
create type notify_kind    as enum ('reply', 'mention', 'thread_post', 'badge', 'moderation');
create type sub_mode       as enum ('watching', 'tracking', 'normal', 'muted');
create type report_status  as enum ('open', 'accepted', 'rejected');
create type reaction_kind  as enum ('like', 'thanks', 'insightful');
```

> 「已解决 / 置顶 / 精华」不做成 `thread_status` 的枚举值。它们是**互相独立**的布尔属性，塞进一个枚举会产生 2³ 种组合，而实际只需要 3 个独立位。

### 5.2 核心表

```sql
-- 头衔：按活跃度自动解锁的标签，不是权限。三个门槛是与关系，0 表示不要求。
create table titles (
  id          uuid primary key default gen_random_uuid(),
  slug        varchar(32) not null,
  name        varchar(24) not null,
  description varchar(120),
  min_posts   int not null default 0,
  min_likes   int not null default 0,
  min_days    int not null default 0,
  priority    int not null default 0,                -- 只决定自动挑哪一个，不参与解锁
  is_active   boolean not null default true
);
create unique index titles_slug_lower_idx on titles (lower(slug));

create table users (
  id            uuid primary key default gen_random_uuid(),
  handle        citext not null unique,              -- 登录名与 @提及用同一个
  display_name  text   not null,
  email         citext not null unique,
  password_hash text   not null,
  avatar_key    text,                                -- 对象存储里的键，不是 URL
  bio           text,
  role          user_role not null default 'member',
  trust_level   int  not null default 0 check (trust_level between 0 and 3),
  suspended_until timestamptz,                       -- 禁言到期时间，null 表示未禁言
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz,
  email_verified_at timestamptz,                     -- null = 未验证；没配邮件通道时注册即写入
  title_id      uuid references titles(id) on delete set null  -- null = 自动按活跃度算
);

create table boards (
  id          uuid primary key default gen_random_uuid(),
  slug        citext not null unique,
  name        text not null,
  summary     text,
  position    int  not null default 0,
  is_private  boolean not null default false,
  created_at  timestamptz not null default now()
);

create table board_moderators (
  board_id   uuid not null references boards(id) on delete cascade,
  user_id    uuid not null references users(id) on delete cascade,
  added_by   uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (board_id, user_id)
);
create table threads (
  id            uuid primary key default gen_random_uuid(),
  board_id      uuid not null references boards(id),
  author_id     uuid not null references users(id),
  title         text not null,
  status        thread_status not null default 'open',
  is_pinned     boolean not null default false,
  is_featured   boolean not null default false,
  solved_post_id uuid references posts(id),          -- 非空即「已解决」
  post_seq      int not null default 0,              -- 楼层号分配用，只增不减
  post_count    int not null default 0,              -- 可见回复数
  view_count    int not null default 0,
  last_posted_at timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  title_tokens  text not null default '',            -- jieba 切好的标题，空格分隔
  body_tokens   text not null default '',            -- jieba 切好的首楼正文
  search_vector tsvector generated always as (
    setweight(to_tsvector('simple', title_tokens), 'A') ||
    setweight(to_tsvector('simple', body_tokens),  'B')
  ) stored
);

create table posts (
  id            uuid primary key default gen_random_uuid(),
  thread_id     uuid not null references threads(id) on delete cascade,
  author_id     uuid not null references users(id),
  floor         int  not null,
  reply_to_id   uuid references posts(id),           -- 楼中楼：被回复的楼层
  quote_post_id uuid references posts(id),           -- 引用块：被引用的楼层
  body_md       text not null,
  body_html     text not null,                       -- 服务端 sanitize 后
  body_text     text not null,                       -- 纯文本，检索与摘要用
  state         post_state not null default 'visible',
  edited_at     timestamptz,
  edit_count    int not null default 0,
  created_at    timestamptz not null default now(),
  unique (thread_id, floor)
);
```

**楼层号为什么这样分配**：发帖事务里先 `update threads set post_seq = post_seq + 1 where id = $1 returning post_seq`，拿到的值就是这个楼层的 `floor`。行锁保证并发下不重号；`post_seq` 只增不减，所以删除楼层后编号不重排（C-01 的第一条要求）。软删除的帖子保留行，前端渲染成占位。

### 5.3 关系与辅助表

```sql
create table tags (
  id    uuid primary key default gen_random_uuid(),
  slug  citext not null unique,
  name  text not null,
  usage_count int not null default 0
);

create table thread_tags (
  thread_id uuid not null references threads(id) on delete cascade,
  tag_id    uuid not null references tags(id)    on delete cascade,
  primary key (thread_id, tag_id)
);

create table reactions (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references posts(id) on delete cascade,
  user_id     uuid not null references users(id) on delete cascade,
  kind        reaction_kind not null default 'like',
  created_at  timestamptz not null default now(),
  unique (post_id, user_id, kind)
);

create table subscriptions (
  user_id   uuid not null references users(id) on delete cascade,
  thread_id uuid not null references threads(id) on delete cascade,
  mode      sub_mode not null default 'tracking',
  primary key (user_id, thread_id)
);

create table notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id)  on delete cascade,
  actor_id   uuid references users(id)           on delete set null,
  kind       notify_kind not null,
  thread_id  uuid references threads(id)         on delete cascade,
  post_id    uuid references posts(id)           on delete cascade,
  read_at    timestamptz,                            -- 粒度：(用户, 事件)
  created_at timestamptz not null default now()
);

create table reports (
  id           uuid primary key default gen_random_uuid(),
  reporter_id  uuid not null references users(id),
  post_id      uuid references posts(id) on delete set null,
  thread_id    uuid references threads(id) on delete set null,
  reason       text not null,
  detail       text,
  status       report_status not null default 'open',
  handled_by   uuid references users(id),
  handled_at   timestamptz,
  resolution   text,                                 -- 回告举报人的那一句
  created_at   timestamptz not null default now()
);

create table audit_logs (
  id           bigserial primary key,
  actor_id     uuid references users(id),
  action       text not null,                        -- 'post.hide' / 'user.suspend' / 'thread.merge' …
  target_type  text not null,
  target_id    uuid not null,
  before       jsonb,
  after        jsonb,
  ip           inet,
  created_at   timestamptz not null default now()
);

create table sessions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id) on delete cascade,
  token_hash  text not null unique,
  user_agent  text,
  ip          inet,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

create table post_revisions (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references posts(id) on delete cascade,
  editor_id  uuid not null references users(id),
  body_md    text not null,
  body_html  text not null,
  created_at timestamptz not null default now()
);

-- 站点设置：一行一项，值是 jsonb（布尔 / 整数 / 字符串都装得下）。
-- 目录与取值范围在代码里（apps/api/src/modules/settings/catalog.ts），表只管存。
create table site_settings (
  key        varchar(64) primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null
);

-- 权限组。四个内置组由 role 绑定（is_builtin = true），成员资格仍由 users.role 决定；
-- 其它组靠 permission_group_members 放人。最终权限 = 主组 ∪ 附加组 ∪ 单独授予。
create table permission_groups (
  id          uuid primary key default gen_random_uuid(),
  slug        varchar(32) not null,
  name        varchar(32) not null,
  description varchar(200),
  permissions jsonb not null default '[]',
  is_builtin  boolean not null default false,
  role        user_role,                              -- 内置组绑定的角色，其它组为 null
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index permission_groups_slug_lower_idx on permission_groups (lower(slug));
create unique index permission_groups_role_idx on permission_groups (role);

create table permission_group_members (
  group_id uuid not null references permission_groups(id) on delete cascade,
  user_id  uuid not null references users(id) on delete cascade,
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- 后台权限的单项授予。role = admin 的人无需这里的任何一行。
create table admin_privilege_grants (
  user_id    uuid not null references users(id) on delete cascade,
  privilege  varchar(64) not null,
  granted_by uuid references users(id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, privilege)
);

-- 邀请码。max_uses = 0 表示不限次数。
create table invitation_codes (
  id         uuid primary key default gen_random_uuid(),
  code       varchar(32) not null,
  note       varchar(200),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  max_uses   integer not null default 1,
  used_count integer not null default 0,
  expires_at timestamptz,
  revoked_at timestamptz
);

-- 谁用了哪张码。一人一码只记一次，重复核销不会多出一行。
create table invitation_redemptions (
  code_id uuid not null references invitation_codes(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  used_at timestamptz not null default now(),
  primary key (code_id, user_id)
);

-- 上传的文件。key 是相对存储根目录的路径（年/月/uuid.ext），也是 URL 的尾段。
create table files (
  id          uuid primary key default gen_random_uuid(),
  key         varchar(120) not null,
  filename    varchar(255) not null,
  mime_type   varchar(64) not null,
  size        integer not null,
  width       integer,
  height      integer,
  provider    varchar(16) not null default 'local',
  uploaded_by uuid references users(id) on delete set null,
  created_at  timestamptz not null default now()
);

-- 私信：不建会话表，会话由「按对方分组取最后一条」推出来。
create table direct_messages (
  id           uuid primary key default gen_random_uuid(),
  sender_id    uuid not null references users(id) on delete cascade,
  recipient_id uuid not null references users(id) on delete cascade,
  body         varchar(2000) not null,
  read_at      timestamptz,                          -- null = 未读
  created_at   timestamptz not null default now()
);

-- 屏蔽：只影响私信，双向计算；不隐藏历史，也不隐藏公开帖子。
create table user_blocks (
  blocker_id uuid not null references users(id) on delete cascade,
  blocked_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);

-- 邮件令牌：找回密码与邮箱验证共用一张表，两种用途靠 kind 区分。
-- 库里只存 sha256，明文只在邮件里出现一次。
create table auth_tokens (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id) on delete cascade,
  kind       varchar(24) not null,                   -- password_reset | email_verify
  token_hash varchar(64) not null,
  expires_at timestamptz not null,
  used_at    timestamptz,                            -- 用过就留着，不再复用
  created_at timestamptz not null default now()
);
```

> `audit_logs` **只插入，不更新**。数据库中用一个 `before update` 触发器直接 `raise exception`，把这条例规变成机器强制的，而不是文档里的君子协定。唯一的例外是「清理过期审计」：同一触发器在 `before delete` 上放行 `current_setting('tiez.audit_purge', true) = 'on'` 的会话，而那个开关由 `POST /admin/audit/prune` 在事务里用 `set local` 打开 —— 作用域只到那个事务结束，连接回池后不会留下一个「可以删日志」的会话。

### 5.4 索引

```sql
create index threads_board_recent  on threads (board_id, last_posted_at desc)
  where status <> 'archived';
create index threads_search        on threads using gin (search_vector);
create index threads_title_trgm    on threads using gin (title gin_trgm_ops);
create index posts_thread_floor    on posts (thread_id, floor);
create index posts_author_recent   on posts (author_id, created_at desc);
create index reactions_post        on reactions (post_id) where kind = 'like';
create index notifications_inbox   on notifications (user_id, read_at nulls first, created_at desc);
create index reports_open          on reports (created_at) where status = 'open';
create index sessions_token        on sessions (token_hash);
create index tags_usage            on tags (usage_count desc);
create index admin_privilege_grants_user on admin_privilege_grants (user_id);
create index board_moderators_user_idx on board_moderators (user_id);
create unique index invitation_codes_code_idx on invitation_codes (code);
create index invitation_codes_created_idx on invitation_codes (created_at desc);
create unique index files_key_idx on files (key);
create index files_uploader_idx on files (uploaded_by, created_at desc);
create unique index auth_tokens_hash_idx on auth_tokens (token_hash);
create index auth_tokens_user_idx on auth_tokens (user_id, kind, created_at desc);
create index direct_messages_inbox_idx on direct_messages (recipient_id, created_at desc);
create index direct_messages_outbox_idx on direct_messages (sender_id, created_at desc);
create index user_blocks_blocked_idx on user_blocks (blocked_id);
```

### 5.5 检索的中文分词

`tsvector` 的内置解析器不切中文（`simple` 配置会把整句当一个词）。做法：

1. 写入帖子时，服务端用 `@node-rs/jieba` 把标题与首楼正文切成词，空格拼接，存进 `threads.title_tokens` / `threads.body_tokens`。
2. `search_vector` 是生成列，由这两个字段合成 `tsvector`，权重 A（标题）/ B（正文）。
3. 查询时，把用户输入同样切词拼接，转成 `websearch_to_tsquery('simple', ...)`。
4. 高亮用 `ts_headline('simple', body_text, query)`，服务端产出带 `<mark>` 的片段，前端只做 `dangerouslySetInnerHTML` 白名单渲染（`<mark>` 之外全部剥掉）。
5. 标题模糊匹配（错别字、少字）走 `pg_trgm` 的 `similarity(title, $1) > 0.3`，作为 tsquery 结果不足时的补充。

> 为什么不用 `zhparser`：它需要在数据库侧编译 C 扩展，容器镜像与 CI 都要额外维护；把分词放在 Node 侧，数据库保持原版镜像。

---

## 6. 应用层 API

统一前缀 `/api`。全部 `application/json`。错误体固定为 `{ error: { code, message, fields? } }`。

### 6.1 约定

| 项 | 约定 |
|----|------|
| 鉴权 | httpOnly cookie `tiez_session`；`SameSite=Lax`；生产环境 `Secure` |
| 会话 | **绝对过期**：创建时定死 `expires_at`（14 天，`SESSION_TTL_MS`），之后不再因为「有请求」而续期。滑动续期会让一条被偷走的会话永远有效，而用户能做的只是「下次打开发现要重新登录」 |
| 分页 | 游标分页，`?cursor=<opaque>&limit=<1..50>`；响应带 `nextCursor` |
| 幂等 | `POST` 创建类接口接受 `Idempotency-Key` 头，24 小时内重复请求返回同一结果 |
| 时间 | 一律 ISO 8601 UTC 字符串，例如 `2026-01-04T09:12:33.000Z` |
| 版本 | 路径不带版本号；破坏性改动通过新增字段 + 弃用期过渡 |
| 错误码 | `unauthenticated` `forbidden` `not_found` `validation_failed` `rate_limited` `conflict` `locked` `suspended` |

### 6.2 端点

**账号**

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/auth/register` | `{handle, displayName, email, password}` → 建号并登录 |
| POST | `/auth/login` | `{identifier, password}` → 建 session |
| POST | `/auth/logout` | 销毁当前 session |
| GET | `/auth/me` | 当前用户 + `capabilities: string[]` |
| PATCH | `/users/me` | 改 displayName / bio / avatarKey / handle（受开关限制）/ titleId（`null` = 回到自动） |
| GET | `/users/me/titles` | 自己够得着的头衔：`current`（当前显示的）+ `available`（已解锁的） |
| PUT | `/users/me/password` | 改密码（需旧密码），并踢掉其他 session |
| GET | `/auth/sessions` | 自己的登录设备列表（`id` / `current` / `createdAt` / `expiresAt` / `userAgent` / `ipAddress`） |
| DELETE | `/auth/sessions/:id` | 踢掉一条；踢到当前这条时响应里清 cookie，`{current: true}` |
| DELETE | `/auth/sessions` | 踢掉除当前之外的全部，`{revokedSessions: number}` |
| POST | `/auth/password/forgot` | `{email}` → **恒 202** `{ok: true}`；有这个邮箱才发信 |
| POST | `/auth/password/reset` | `{token, password}` → 改密并踢掉全部会话，`{revokedSessions}` |
| POST | `/auth/email/verify` | `{token}` → 标记邮箱已验证，`{verified: true}` |
| POST | `/auth/email/resend` | 需登录；重发验证邮件，202 `{sent: true}` |

> `POST /auth/login` 的响应里**没有 session 字段**：会话由路由层在 `rotateSession` 里建（要作废浏览器里那条旧会话，只有路由拿得到 `request.cookies`）。早先 service 也建过一条，那条永远不交给客户端，成孤儿会话——14 天后才过期，期间在「登录设备」里显示成一台不存在的设备。

> 登录设备列表**不解析 User-Agent**：要正确识别设备类型得维护一份不断过期的特征库，识别错了比不识别更糟；原样回显 UA 加 IP，足够用户判断「这条是不是我」。列表只含未过期的会话。

> **邮件通道默认不存在，所以整条链路会自己关掉**：只有配了 `MAIL_URL`（或非生产环境显式打开 `MAIL_LOG`）时 `mailConfigured()` 才为真，而 `getSettings()` 会把 `mail.passwordResetEnabled` / `mail.emailVerificationRequired` 与它相与 —— 没配 SMTP 的站点不会因为「设置里开着」就把所有人关在门外，也不会给出一个点了没反应的「忘记密码」。发信失败只记日志、不抛错：注册不该因为邮件服务器抽风变成 500。
>
> **`/auth/password/forgot` 恒回 202**，无论邮箱是否存在：回 404 等于提供一个「这个邮箱在不在本站注册过」的查询接口。密码重设与邮箱验证的令牌是 32 字节随机值的 base64url，库里只存 sha256（库被读走也换不回可用链接），有效期分别是 30 分钟与 24 小时，`consumeAuthToken` 用一条带条件的 update 落成「一次性」；重发会让同一用途的旧令牌立刻失效。
>
> 改密（`/auth/password/reset` 与 `/users/me/password`）后踢掉该账号**全部**会话：留着旧会话等于给偷到密码的人一条长期通道。`mail.emailVerificationRequired = true` 时，未验证邮箱的账号从 `capabilities` 里拿掉 `write` 与 `create_thread`（**不动 `moderate` 与 `admin:*`** —— 把未验证的管理员锁在后台外，等于让站点失去救援手段）。
>
> 这三条匿名端点（`password/forgot`、`password/reset`、`email/verify`）在 CSRF 豁免名单里。理由不是「不重要」，而是 `/api/csrf-token` 要求登录才发令牌 —— 忘密码的人没有会话，点邮件链接的人可能在另一台设备上，不豁免等于把这三条锁死成永远 403。被 CSRF 触发的后果也只是「当事人收到一封自己没申请的邮件」：令牌只出现在那封信里。`/auth/email/resend` 要求登录，按常规校验。

**板块与主题**

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/boards` | 板块列表 + 各板块主题数 |
| GET | `/boards/:slug` | 板块详情 |
| GET | `/threads` | `?board=&sort=recent\|newest\|most_replied&filter=unread\|solved\|featured&cursor=` |
| POST | `/threads` | `{boardId, title, bodyMd, tags[]}`；事务内建主题 + 首楼 |
| GET | `/threads/:id` | 主题 + 首楼 + `firstPosts`（默认 20 层） |
| PATCH | `/threads/:id` | 改标题 / 标签（作者或维护者） |
| PUT | `/threads/:id/status` | `{pinned?, featured?, locked?, solvedPostId?}`，维护者 |
| DELETE | `/threads/:id` | 软删除（写 `deleted_at`），作者本人或该板块维护者；维护者删他人写审计 `thread.delete` |

**楼层**

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/threads/:id/posts` | 游标分页；`?sort=earliest\|latest\|best` |
| POST | `/threads/:id/posts` | `{bodyMd, replyToId?, quotePostId?}` → 分配楼层号 |
| GET | `/posts/:id` | 单层 + 所属主题 `{id, title}`；隐藏楼层与已删主题下的楼层均为 404 |
| PATCH | `/posts/:id` | 编辑，写 `post_revisions` |
| DELETE | `/posts/:id` | 软删除，楼层号保留 |
| PUT | `/posts/:id/reaction` | `{kind, on: boolean}` |

**检索**

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/search` | `?q=&board=&tag=&sort=relevance\|newest&cursor=`；返回带 `<mark>` 的 `highlight` |
| GET | `/search/suggest` | `?q=` 前缀补全：标题、标签、用户名三路各自取 5 条 |

**通知**

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/notifications` | `?filter=all\|unread&cursor=` |
| POST | `/notifications/read` | `{ids: string[]}` |
| POST | `/notifications/read-all` | 全部标读 |
| GET | `/notifications/unread-count` | 给侧栏角标用 |

**私信与屏蔽**

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/messages/conversations` | 会话列表（每组最后一条 + 未读数） |
| GET | `/messages/unread` | 未读总数，给侧栏角标 |
| GET | `/messages/:handle` | 对话内容，**打开即全部标读** |
| POST | `/messages/:handle` | `{body}`，成功 **201** |
| GET | `/blocks` | 我屏蔽的人 |
| PUT | `/blocks/:handle` | 屏蔽（幂等） |
| DELETE | `/blocks/:handle` | 解除屏蔽 |

> 注册顺序有意义：`/messages/unread` 必须排在 `/messages/:handle` 之前，否则 "unread" 会被当成用户名。

> 屏蔽双向生效：任一方屏蔽，双方都发不出去，且两方向回同一句「你们之间暂时无法发送私信」——说清谁屏蔽了谁，等于把屏蔽这件事告知被屏蔽者。历史消息仍然可读（响应带 `canSend: false`），公开帖子与楼层不受影响：屏蔽掐的只是私信这一条通道。

> 没有会话表：`GET /messages/conversations` 用 `select distinct on (peer_id) ... order by peer_id, created_at desc` 从消息本身推出来。会话行只是最后一条消息的快照，多一张表就多一处必须同步的状态。

**订阅**

| 方法 | 路径 | 说明 |
|------|------|------|
| PUT | `/threads/:id/subscription` | `{mode: watching\|tracking\|normal\|muted}` |
| GET | `/subscriptions` | 当前用户订阅的主题 |

**治理**

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/reports` | `{postId?, threadId?, reason, detail?}`；`reason` 限于 `垃圾广告` / `辱骂攻击` / `离题内容` / `其它` |
| GET | `/moderation/reports` | 队列，仅维护者 |
| POST | `/moderation/reports/:id/resolve` | `{status, resolution}`，结果回告举报人 |
| PUT | `/moderation/posts/:id/visibility` | `{state: visible\|hidden\|deleted}` |
| PUT | `/moderation/users/:id/suspension` | `{until}\|null` |
| GET | `/moderation/audit` | 审计日志，游标分页 |

> 举报的三个约束都落在服务端：**理由只能是四个固定词之一**（自由文本会出现「广告」「打广告」「发广告」三种写法，想统计的时候就对不上）——补充说明走 `detail`；**不能举报自己的楼层或主题**（自己本来就能改能删，放进队列只是噪音）；**同一目标上的第二条 open 举报返回 409**，靠库里的 `reports_open_unique_idx` 兜底，把 23505 翻成人话而不是 500。

> 处置完一条举报会给举报人发通知（`notifyReportResolved`），带着 `resolution`；同一条举报不能再处置第二次（422）。前端入口在楼层菜单的「举报」：登录用户看不到自己楼层的这一项。

**后台**

| 方法 | 路径 | 权限 |
|------|------|------|
| GET | `/admin/users` | `admin:users` |
| PUT | `/admin/users/:id/role` | `admin:users` |
| PUT | `/admin/users/:id/suspension` | `admin:users` |
| DELETE | `/admin/users/:id` | 仅 `role = admin` |
| POST | `/admin/users/:id/password-reset` | `admin:users`；返回 `{handle, password, revokedSessions}` |
| GET | `/admin/boards` | `admin:boards` |
| POST | `/admin/boards` | `admin:boards` |
| PATCH | `/admin/boards/:id` | `admin:boards`；不收 slug |
| DELETE | `/admin/boards/:id` | `admin:boards`；板块下还有主题则 422 |
| GET | `/admin/boards/:id/moderators` | `admin:boards`；`?q=` 搜成员，返回 `{moderators, candidates}` |
| PUT | `/admin/boards/:id/moderators` | `admin:boards`；`{userIds: string[]}`，整体替换并写 `board.moderators` 审计 |
| GET | `/admin/tags` | `admin:tags`；`?q=` 按名称或 slug 过滤 |
| PATCH | `/admin/tags/:id` | `admin:tags`；`{name?, slug?}`，至少一项 |
| POST | `/admin/tags/:id/merge` | `admin:tags`；`{targetId}`，把来源并进目标 |
| GET | `/admin/settings` | `admin:settings` |
| PUT | `/admin/settings` | `admin:settings` |
| GET | `/admin/privileges` | `admin:privileges` |
| PUT | `/admin/privileges/:userId` | `admin:privileges` |
| GET | `/admin/invitations` | `admin:users`；按创建时间倒序，状态由数据算出 |
| POST | `/admin/invitations` | `admin:users`；`{note?, maxUses?, expiresInDays?}` |
| DELETE | `/admin/invitations/:id` | `admin:users`；作废（不删行） |
| GET | `/admin/audit` | `admin:privileges`（未登记路径的 fail-closed 兜底）；`{total, purgeable, oldest, retentionDays, cutoff}` |
| POST | `/admin/audit/prune` | `admin:privileges`（同上）；按保留期清理，返回 `{deleted, cutoff}` |
| GET | `/admin/groups` | `admin:privileges`；`{groups, permissions}`，权限目录带分组 |
| POST | `/admin/groups` | `admin:privileges`；`{slug, name, description?, permissions?}`，未知权限键 422 |
| PATCH | `/admin/groups/:id` | `admin:privileges`；内置组不能改 slug，管理员组必须保留 `admin:privileges` + `admin:users` |
| DELETE | `/admin/groups/:id` | `admin:privileges`；内置组 403 |
| GET / PUT | `/admin/groups/:id/members` | `admin:privileges`；`{userIds}` 整体替换，不存在的成员 422 |
| GET | `/admin/titles` | `admin:users`；含已停用 |
| POST | `/admin/titles` | `admin:users`；`{slug, name, description?, minPosts?, minLikes?, minDays?, priority?, isActive?}` |
| PATCH | `/admin/titles/:id` | `admin:users`；同上，至少一项 |
| DELETE | `/admin/titles/:id` | `admin:users`；选过它的人回到自动头衔 |

> 权限到路由的映射在 `apps/api/src/modules/admin/privileges.ts` 的 `privilegeForPath`，**未登记的路径 fail-closed**（要求 `admin:privileges`）。`GET /admin/privileges` 支持 `?q=` 按 handle / displayName 全站搜人；不带关键词时给一份策展列表（维护者与已授权者）——「给普通成员单独开一项权限」和「先把他提成维护者」是两件事，不该绑在一起。

> `GET /admin/boards/:id/moderators` 的 `candidates` 来自全站成员搜索（`?q=` 按 handle / displayName 模糊匹配，不带关键词时给最近注册的 20 人），不是「维护者名单」：板块版主常常要从普通成员里挑。`PUT` 整体替换名单，`{userIds}` 里出现不存在的成员返回 422、已注销账号返回 422；成功后写 `board.moderators`，`before` / `after` 存 handle 数组（名单表本身不保留历史）。
>
> 板块版主是**加法**而不是减法：`role = moderator` / `admin` 不受 `board_moderators` 影响，照旧全站有效。做成「维护者必须有 scope 行」会让升级那一刻所有维护者同时失权。详情接口返回的 `canModerate` 由服务端按当前人与该板块现算，前端不要用角色自己推。

> `GET /admin/users` 支持 `?q=`（handle 或 displayName 模糊匹配）、`?role=`、`?status=active|suspended|deleted`（不传时排除已注销）、`?offset=` / `?limit=`；返回项带 `lastSeenAt`（ISO 时间，从未登录为 `null`）。活跃时间由每次带会话的请求写入，按用户节流到 5 分钟一次（`apps/api/src/lib/session.ts` 的 `TOUCH_INTERVAL_MS`），只统计登录会让「最后活跃」退化成「最后登录」。
>
> `POST /admin/users/:id/password-reset` 生成 20 位临时密码（`generateStrongPassword`，字符集去掉 `0`/`O`/`1`/`l`/`I`），**旧密码立刻失效、该账号全部会话被踢**，明文只在响应里出现一次，且**不走邮件**：管理员重置是「这个号已经被接管了」的救援动作，该由操作者当面转交，也不该依赖站点 SMTP 此刻是否活着。明文**不进审计日志**：日志长期留存，留一份可用密码等于把一次性凭证变成永久凭证；审计里只记 `user.password.reset` 与被踢的会话数。已注销账号 422，不存在 404。
> `PUT /admin/users/:id/suspension` 只收 `{suspended: boolean}`：重复提交幂等，不能作用于自己（422），已注销账号返回 422。`DELETE /admin/users/:id` 不经过授予表，`role = admin` 之外一律 403——能禁言与能抹掉一个账号是两种权力；返回 `{mode: "hard" | "soft", handle}`，模式由数据决定（见 8.4）。

> `DELETE /admin/boards/:id` **不做连带删除**：板块下还有主题时返回 422 并报出数量（`{ field: "boardId" }`）。`boards` 表没有软删字段，删就是真删，所以「先清空」这道门只能由使用者自己走。板块 slug 建后不可改（`PATCH` 不收 slug），理由同 URL 与外部链接。

> 标签只提供改名与合并，不提供删除：删掉一个还在被使用的标签，等于让那些主题凭空少一个入口。合并走事务——先取来源标签关联的主题、`on conflict do nothing` 插到目标、删来源关系、删来源标签行；目标的 `usage_count` 用 `count(*)` 重算而不是两条相加（同时挂着两个标签的主题否则会被数两次）。合并不可撤销，审计记 `tag.merge` 与来源、目标的完整快照。改名撞上唯一索引（`tags_slug_lower_idx`）返回 409，不是 500。

> **邀请码**：`invitation_codes`（`code` 16 位、`note`、`max_uses`（0 = 不限）、`used_count`、`expires_at`、`revoked_at`）与 `invitation_redemptions`（`(code_id, user_id)` 主键，一人一码只记一次）。字符集是 `A-Z2-9` 去掉 `O`/`I`/`0`/`1`——手抄时这几个最容易错；库里只存大写无分隔形态，输入时去空格与连字符再大写。核销是一条带条件的 `update … set used_count = used_count + 1 where … and (max_uses = 0 or used_count < max_uses) returning id`，先读后写会让两个人同时注册把最后一名额用成两个。建号失败时退名额（`greatest(used_count - 1, 0)`），但只在用户行还没建出来时退。四种不可用（不存在 / 作废 / 过期 / 用完）合并成同一句 422「邀请码无效或已用完」，分开说等于告诉试码的人「这张确实存在」。作废已用过的码不影响已经进来的人。

> **审计清理是唯一允许删日志的地方**：`audit.retentionDays`（默认 180 天）决定截止时间，`POST /admin/audit/prune` 先按保留期算可清理条数再从库里删。触发器改成「`UPDATE` 永远拒；`DELETE` 仅当 `current_setting('tiez.audit_purge', true) = 'on'` 时放行」，而这个设置只在清理事务里用 `set local` 打开——`set`（会话级）会被连接池带到下一个请求上，等于给之后每次删除留了后门。清理本身写一条 `audit.prune`（`before` 记住留天数与截止时间，`after` 记删了多少条）：最该被审的动作不能恰好不在日志里。这两条路径**不登记进 `privilegeForPath`**，靠 fail-closed 兜底要求 `admin:privileges`——「授予谁能烧日志」这件事没有安全的默认答案。

> `PATCH /threads/:id` 是用户侧的对应入口：作者本人或维护者可以改标题与标签，返回 `{id, title, tags}`。标签在请求里一律是 **slug**（`attachTags` 把收到的字符串小写当 slug 用，显示名只存在 `tags.name`），把显示名回传会把改过名的标签当成新标签重建一行。标题同时写进 `title_tokens`，只改 `threads.title` 会让搜新标题搜不到、搜旧标题反而命中。维护者改别人的主题写 `thread.update` 审计，作者改自己的不写。

**公开配置**

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/public/config` | `{siteTitle, siteDescription, siteUrl, siteKeywords, logoUrl, faviconUrl, footerHtml, registrationMode, registrationEnabled, handleChangeEnabled, passwordResetEnabled, emailVerificationRequired}`，30 秒缓存 |

> 站点标题与描述改由 `site_settings` 决定后，Atom feed 的 `title` / `generator` / `copyright` 与条目里的绝对链接（`site.url` 优先，未填时退回 `WEB_ORIGIN`）、前端侧栏品牌、页面标题、favicon、页脚都读同一处。哪些设置能对外由目录里的 `public` 标记决定，不另写名单。

> **页脚 HTML 在出口清洗**：库里存原文，`getPublicConfig()` 用 `sanitize-html` 过一遍（标签白名单 `a/br/strong/em/p/span`，`allowedSchemes` 只有 `http` / `https` / `mailto`，`a` 标签自动补 `rel="nofollow ugc noopener"`）。清洗规则必须能随版本收紧，所以不存清洗后的结果。

> 注册是**三态** `registration.mode`：`open` 正常注册；`invitation` 必须带 `inviteCode`，缺码返回 422（`{ field: "inviteCode" }`，话术「本站目前仅限邀请注册」），码不可用也返回 422；`closed` 返回 403「本站已关闭注册」。两条话术不同是有意的——都回「关闭了注册」会让被邀请的人以为站点不招人。缺码用 422 而不是 403，是因为它不是「你没资格」，而是「少填了一个字段」。

**站点设置目录**（20 项，八组；`type` 决定后台控件与校验方式）

| 分组 | 键 | 类型 | 默认值 | 取值范围 | 对外 |
|------|-----|------|--------|----------|------|
| 站点信息 | `site.title` | string | `Tiez` | ≤ 60 | ✓ |
| 站点信息 | `site.description` | string | `Tiez 论坛的最新主题` | ≤ 200 | ✓ |
| 站点信息 | `site.url` | string(url) | 空 | ≤ 200，可为空 | ✓ |
| 站点信息 | `site.keywords` | string | 空 | ≤ 200，可为空 | ✓ |
| 外观 | `site.logoUrl` | string(url) | 空 | ≤ 500，可为空 | ✓ |
| 外观 | `site.faviconUrl` | string(url) | 空 | ≤ 500，可为空 | ✓ |
| 外观 | `site.footerHtml` | string | 空 | ≤ 2000，可为空 | ✓（清洗后） |
| 注册 | `registration.mode` | enum | `open` | `open` / `invitation` / `closed` | ✓ |
| 内容 | `content.minPostLength` | integer | 2 | 1–500 | — |
| 内容 | `content.maxPostLength` | integer | 60000 | 100–200000 | — |
| 内容 | `content.maxTagsPerThread` | integer | 4 | 0–10 | — |
| 内容 | `content.entryMinTrust` | integer | 3 | 0–4 | — |
| 用户 | `user.handleChangeEnabled` | boolean | `false` | — | ✓ |
| 邮件 | `mail.passwordResetEnabled` | boolean | `true` | — | ✓ |
| 邮件 | `mail.emailVerificationRequired` | boolean | `false` | — | ✓ |
| 访问限速 | `rateLimit.enabled` | boolean | `true` | — | — |
| 访问限速 | `rateLimit.windowMs` | integer | 60000 | 1000–3600000 | — |
| 访问限速 | `rateLimit.max` | integer | 60 | 1–100000 | — |
| 访问限速 | `rateLimit.authMultiplier` | integer | 2 | 1–100 | — |
| 维护 | `audit.retentionDays` | integer | 180 | 30–3650 | — |

> `type` 是 `string` / `boolean` / `integer` / `enum` 四选一；`format: "url"` 的字符串只接受站内路径（以 `/` 开头且不以 `//` 开头）或 `http(s)://` 地址——把 `javascript:` 填进 logo 会变成一个可点的 XSS 入口。未知键一律 422：写得进库、读不出来，只会让人以为生效了。

> `user.handleChangeEnabled` 默认关闭：用户名已经出现在历史楼层的引用、@提及与外部链接里，改名会让这些引用指空。打开后 `PATCH /users/me` 才接受 `handle`，撞唯一索引返回 409。

> `mail.*` 两项存的是**意愿**，读出来的是**生效值**：`getSettings()` 会把它们与 `mailConfigured()` 相与，所以没配 `MAIL_URL` 的部署里这两项恒为 `false`。公开配置给的是生效值 —— 前端据此决定要不要显示「忘记密码」与「重新发送验证邮件」。

> 限速四项在路由注册时读不到（那时没有请求上下文），所以限速钩子用 `getSettingsSnapshot()`：同步返回最近一次已知值，缓存过期时后台异步刷新，读失败按默认值继续。`rateLimit.authMultiplier` 只在请求带会话 cookie 时生效（只看有没有，不验签——限速是粗粒度闸门，伪造 cookie 换到更宽的桶没有收益）。`rateLimit.enabled = false` 时把路由的 allowList 置真，整个限速跳过。

**上传**

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/uploads` | 需登录。`multipart/form-data`，限 5 MB，只收 png/jpeg/webp；返回 `{id, key, url, filename, mimeType, size, width, height, maxBytes}` |
| GET | `/uploads/*` | 公开取图；`Cache-Control: public, max-age=31536000, immutable`，`Content-Type` 由库里那一行决定 |

> 上传接口的**文件类型判定读文件头魔数，不信 `Content-Type`**。用 `file-type` 库读，不手写字节判断（准则十三）。扩展名只由判定结果决定（`png`/`jpg`/`webp`），用户传的文件名只存进 `files.filename`，不参与路径。拒收 SVG（能带脚本，同源图片可读 DOM）与 GIF（多帧会把一整页节奏带跑）。

> 存储路径是 `key = 年/月/uuid.扩展名`：按年月分目录，避免一个目录堆几万个文件；随机名让「猜地址」没有意义。取图**先查库再读盘**——磁盘上的孤儿文件（删档失败、手工拷贝）不应该能被 URL 直接读到。key 来自 URL，所以拼绝对路径时做越界检查（`resolve` 之后必须以存储根目录开头）。存储根目录由 `UPLOAD_DIR` 决定，缺省是 `apps/api/var/uploads`，生产应指到挂载卷。

---

## 7. 前端屏幕与组件映射

**这一节是准则十、十五的落点**：每一屏用哪些设计系统导出，写死在这里。实现时照表取件；表里没有的组件，就是缺口（见第 9 节）。

### 7.1 路由表

| 路径 | 屏幕 | 是否需要登录 |
|------|------|:-----------:|
| `/` | 首页（全部主题） | 否 |
| `/b/:slug` | 板块 | 否 |
| `/t/:id` | 主题详情 | 否 |
| `/new` | 发新帖 | 是 |
| ~~`/p/:id/edit`~~ | 编辑楼层 —— **改为主题页内的 Dialog** | 是 |
| `/u/:handle` | 成员主页 | 否 |
| `/notifications` | 通知收件箱 | 是 |
| `/messages`、`/messages/:handle` | 私信 | 是 |
| `/search` | 搜索结果 | 否 |
| `/settings` | 个人设置 | 是 |
| `/login` / `/register` | 登录 / 注册 | — |
| `/moderation` | 治理台 | 维护者 |
| `/insights` | 度量看板 | 维护者 |
| `/w`、`/w/:slug`、`/w/:slug/edit` | 条目 | 写需等级 3 |
| `/embed/t/:id` | 嵌入卡片（不套外壳） | 否 |

> 实现时删掉了三条早先写在导航里的路由（`/latest` `/participated` `/tags`）：
> spec 从未定义它们，点下去是 404。导航项只要存在用户就会点，
> 点了 404 比没有这一项更糟。

### 7.2 组件映射表

| 屏幕 | 用到的设计系统组件 | 说明 |
|------|------------------|------|
| **外壳**（所有屏） | `Sidebar` 族（`Sidebar`/`SidebarHeader`/`SidebarBrand`/`SidebarToggle`/`SidebarContent`/`SidebarGroup`/`SidebarGroupLabel`/`SidebarGroupContent`/`SidebarItem`/`SidebarFooter`/`SidebarSeparator`） | `SidebarItem` 的 `badge` 放未读计数，`unread` 放蓝点 |
| 外壳 · 顶栏 | `Input`（搜索框）+`Button`（icon-sm）+ `Segmented`（密度）+ `DropdownMenu`（用户菜单）+ `Tooltip`（图标按钮） | |
| 外壳 · 右栏 | `Card` 族 + `Separator` + `Avatar`/`AvatarStack` | 与 `apps/preview` 的 `RailSection`/`StatGrid` 一致 |
| **首页** | `Tabs`（最新/精华/待解决/我参与的）+ `DropdownMenu`（排序）+ `Banner`（公告）+ `ArticleCard`/`ArticleCardGrid`（精选）+ `EmptyState` + `Pagination` 或 `InfiniteScroll`（二选一，见 D-04） | 列表行是组合：`Avatar`+`Badge`+`AvatarStack`+`RelativeTime` |
| **板块** | 同首页，去掉 `Banner`，加 `Breadcrumb` | |
| **主题详情** | `Breadcrumb` 族 + `Badge`（已解决/精华/置顶）+ `Card`（正文）+ `Tabs`（最早/最新/最佳）+ `Banner`（最佳答案提示）+ `Reaction`/`ReactionGroup` + `RelativeTime` + `Textarea`（快速回复）+ `ConfirmDialog` + `ToastProvider`/`useToast` | 楼层里的引用块是 `blockquote` + `border-l-2 border-border-strong` |
| **发帖 / 编辑** | `Field`/`FieldLabel`/`FieldHint`/`FieldError` + `Input` + `Select`（板块）+ `RichTextEditor`（正文）+ `Badge`（已选标签）+ `Button` + `Banner`（草稿恢复） | **不要**在外面再套 `EditorToolbar`，`RichTextEditor` 自带 |
| **成员主页** | `Avatar` + `Badge`（角色/等级）+ `Tabs`（主题/回复/获赞）+ `Table`（统计）+ `Progress`（等级进度） | |
| **通知** | `Tabs`（全部/未读）+ 列表行 `Avatar`+`RelativeTime`+`Badge` + `Button`（标读）+ `EmptyState` | |
| **搜索** | `Input` + `Select`（范围）+ `Segmented`（排序）+ `Breadcrumb` + `EmptyState` | 高亮片段用 `<mark>`，样式走 `bg-highlight` |
| **设置** | `Field` 族 + `Input` + `Textarea` + `Switch` + `Select` + `Avatar` + `Button` | |
| **登录 / 注册** | `Card` + `Field` 族 + `Input` + `Button` + `Banner`（错误） | 居中单列，不套外壳 |
| **治理台** | `Tabs` + `Table` 族 + `Badge` + `Dialog`/`ConfirmDialog` + `DropdownMenu` + `Pagination` + `EmptyState` | 举报处置弹窗用 `Dialog`，二次确认用 `ConfirmDialog` |
| **通用** | `Skeleton`（加载）+ `Spinner`（提交中）+ `Banner`（错误）+ `ToastProvider`（结果反馈） | 每个数据区块都要有加载态与空态 |

### 7.3 组合出来的三个「伪组件」

它们不是新组件，是**同一批设计系统组件的固定组合**，各写一个文件放在 `screens/` 内部，不进设计系统：

| 名字 | 组合 | 为什么不算缺口 |
|------|------|--------------|
| `TopicRow` | `Avatar`+`Badge`+`AvatarStack`+`RelativeTime`+排版 | 全部是设计系统组件的布局排列 |
| `StatusBadges` | 三个 `Badge` 的条件渲染 | |
| `QuoteBlock` | `blockquote` + `border-l-2 border-border-strong` | 纯样式，不是控件 |

> 判断标准回到准则十五第 2 步：**能由现成组件拼出来 → 用现成组件拼**。拼的时候不许顺手写原生控件、不许引入别的东西。

---

## 8. 设计系统使用规约（本项目的落地细则）

### 8.1 颜色

只用语义 token。**论坛最容易破功的三处**，提前定死：

| 场景 | 正确 | 错误 |
|------|------|------|
| 品牌色当文字 | `text-primary-strong` | `text-primary`（暗色页只有 4.04:1） |
| 已解决标记 | `Badge variant="success"` | `text-emerald-600` |
| 引用块边框 | `border-border-strong` | `border-gray-300` |

### 8.2 时间

- 列表与楼层用 `RelativeTime`（7 天内相对，之后转绝对）。
- 绝对时间用 `Intl.DateTimeFormat`，不引日期库。
- 存 UTC，前端按浏览器时区渲染。

### 8.3 头像

- `Avatar` 的 `src` **只接受本站上传的图片**（`/uploads/...` 经 API 代理），不接 Gravatar 或任何外部图床——准则十五「图片」一行。
- 没有头像时渲染首字母，**不要**去生成 identicon（那要引库，且不是设计系统的一部分）。

### 8.4 图片

- 帖子里的图片走 `POST /uploads`，服务端存本地对象目录（开发期）或 S3 兼容存储（生产）。
- **不允许**在编辑器里内联 base64（C-07），也不允许贴外链图片。

### 8.5 暗色

- 切换落在 `document.documentElement.classList`，与 `apps/preview` 完全一致。
- 偏好存 `localStorage`，首屏用内联脚本读取以免闪烁——这一段内联脚本不受 `DS-IMPORT` 约束（它是 `index.html` 里的，不在 `src/`）。

---

## 9. 组件缺口台账

准则十五要求：缺口一旦确认，**停手上报**。下面每一条都是当前可以预见的缺口，先在 spec 里登记，实现到那里时不需要重新发现一遍。

| ID | 缺什么 | 用在哪 | 现状 | 处置 |
|----|--------|--------|------|------|
| G-01 | 编辑器图片节点 | C-07 帖子配图 | **已解决**：设计系统加了 `@tiptap/extension-image`，`RichTextEditor` 新增 `onImageUpload?: (file: File) => Promise<string \| null>`；挑文件与插入由编辑器做，上传由宿主做（编辑器不认识上传接口） | 已按「设计系统加扩展」落地，应用层零新增依赖 |
| G-02 | 图表 | C-09 健康度度量 | 设计系统无任何图表组件 | 第一版不做（C-09 在第二阶段）。届时要么设计系统加图元，要么你批准引库 |
| G-03 | 标签输入 | 发帖页选标签 | 无 `TagInput` | **可组合**：`Field`+`Input`+`Badge`+键盘事件，不新增组件 |
| G-04 | 虚拟滚动 | 长主题（500+ 层） | `InfiniteScroll` 只解决「加载更多」，不解决 DOM 节点过多 | 第一版不做。超过 200 层用 `Pagination` 分段，不做虚拟化 |
| G-05 | 代码高亮样式 | 帖子里的代码块 | `shiki` 产出 HTML，但配色要用 `fds.css` 的 `--color-code-bg` 等 token | 不改设计系统：`shiki` 用 `css-variables` 主题，颜色映射到现有 token |
| G-06 | 富文本只读渲染 | 楼层与主题正文回显 | **真缺口**。`RichTextEditor` 不能顶替：`rich-text-editor.tsx:74` 的 `!editable && "opacity-60"` 会让正文整体变灰，`:73` 的 `min-h-[26rem] px-10 py-9` 是写稿区尺寸，且它是编辑器实例、`content` 只在初始化时读一次 | **需要你决定**：给设计系统加只读渲染组件，还是应用层直接用 `.fds-prose` 容器（见 D-08） |
| G-07 | 搜索框图标与快捷键角标 | 顶栏搜索 | 不是缺口。`Input` 是纯 `forwardRef` 的 `<input>`（`input.tsx:5-8`），无前后缀插槽，但 `apps/preview/src/shell.tsx:163-176` 已用 `relative` 包裹 + 绝对定位 `lucide` 图标与 `kbd` 角标验证可行 | **可组合**，沿用 preview 的写法 |
| G-08 | 分栏布局 | 主题详情左右两栏 | 无 `SplitPane` | **可组合**：flex + `w-sidebar` 语义宽度；`apps/preview` 已验证该做法可行 |

> **G-01 与 G-06 需要你在实现前给结论**（对应 D-02、D-08）。其余各条已在 spec 里定了做法，不需要额外确认。

---

## 10. 遵守检测的扩展

新应用落地后，检测器的扫描范围与白名单需要跟着调整。**这不是「改脚本让违规通过」，而是扩大适用范围**——但按准则十一，改动本身要你批准。

### 10.1 扫描根（D-05）

当前 `DEFAULT_ROOTS = ["apps", "src"]`。加入 `apps/api` 后，服务端代码会被 `DS-COMPONENT` 之类的 UI 规则误伤（服务端本来就没有 UI 组件）。

建议改为：

```
["apps/web/src", "apps/preview/src", "src"]
```

理由：`DS-*` 系列规则是 **UI 层规则**，它们的判定依据是「设计系统是唯一 UI 来源」。服务端不渲染任何东西，套用这些规则没有意义，只会产生噪声，噪声会让人开始想要豁免——而这正是规则被绕过的开端。

### 10.2 依赖白名单（D-06）

`DS-IMPORT` 当前只放行 `react` / `react-dom` / `@flygeon/design-system` / `lucide-react` / 相对路径 / `@/`。`apps/web` 必然需要路由与数据层，这些不在 UI 维度上，却被同一条规则拦住；前端改 Preact 后，`preact` 与 `preact-iso` 也得放行。

**白名单分两级，都写死在脚本里。**

| 级别 | 内容 | 加一条的代价 |
|------|------|------------|
| UI 依赖 | `@flygeon/design-system`、`lucide-react` | 只可能由设计系统提供，**永不扩表** |
| 运行时依赖 | `react`、`react-dom`、`preact`、`preact-iso`、`@tanstack/preact-query`、`zod` | 每条都要：改脚本 + 补进本表 + 说明理由 + 你点头 |

`react` / `react-dom` 留在表里不是遗漏：`preact/compat` 把它们别名到 Preact，应用代码里写 `import { useState } from "react"` 是**主流 Preact 写法**，检测器放行的是这个说明符。

这样一来，「UI 只有一条来源」这条铁律不但没松动，反而更清楚了：**任何第三方 UI 库都进不了这张表**，因为 UI 那一级是封闭的。

### 10.3 新增规则（可选，D-07）

| 候选规则 | 拦什么 | 要不要 |
|---------|--------|:------:|
| `DS-ASSET` | `<img src="https://...">`、`url(https://...)` 这类外链资源 | 建议要——准则十五的「图片」一行目前没有机器检查 |
| `DS-TEXT` | 中文硬编码？ | **不要**。第一版单语言，硬拦会增加噪声 |

---

## 11. 里程碑与验收

每个里程碑结束时必须同时满足：`npm run check` 退出码 0、`npm run typecheck` 退出码 0、`npm test` 全绿。

### M0 · 地基（预估 1 个工作日）

- `apps/api` 脚手架：Fastify + Drizzle + 第一个迁移（`users` / `sessions`）
- `apps/web` 脚手架：Vite + Preact + `preact-iso` + `@tanstack/preact-query`，空外壳能跑
- **兼容验证（先于一切 UI 代码）**：`preact/compat` 别名下，设计系统的 `Button` / `Dialog` / `DropdownMenu` / `Tooltip` / `Select` 逐个在浏览器里点一遍——Radix 对 ref 转发与合成事件有明确依赖，跑不通就在这一步停下来上报
- 检测器按 10.1 / 10.2 调整并补测试
- 根 `package.json` 增加 `dev`（并行起两个应用）、`db:migrate`、`db:seed`

**验收**：`npm run dev` 起两个进程，浏览器打开出现带 Sidebar 的空壳；`npm run check` 仍然 0。

### M1 · 只读浏览（预估 2 个工作日）

- 板块、主题列表、主题详情三个接口 + 三屏
- 种子数据：3 个板块、8 个主题（复用 `apps/preview/src/data.ts` 的文案）
- `Pagination` 接上真实数据；加载态用 `Skeleton`；空态用 `EmptyState`

**验收**：能从头到尾点完一屏不出现原生控件；`npm run check` 0。

### M2 · 写作与互动（预估 3 个工作日）

- 注册登录、session、权限矩阵
- 发帖、回复、编辑、软删除、楼层号分配
- 引用块、楼中楼两层、最佳答案
- 点赞（`Reaction`）
- `RichTextEditor` 接入，服务端 `sanitize-html` + `shiki` 高亮

**验收**：两个浏览器窗口互相回帖，楼层号连续且删除后不重排；编辑后 `post_revisions` 有记录。

### M3 · 检索与通知（预估 2 个工作日）

- jieba 分词写入、`tsvector` 检索、`ts_headline` 高亮
- 通知四类事件、订阅四档、未读角标
- 搜索屏与通知屏

**验收**：搜「索引」能命中文档里含该词的主题；对手里没有该词的主题不出现。通知在对方回帖后 30 秒内出现（轮询）。

### M4 · 治理（预估 2 个工作日）

- 举报、处置、隐藏、禁言、审计日志
- 治理台屏幕

**验收**：审计日志在数据库层面无法被 update / delete（触发器直接报错）。

### M5 · 后续能力

C-06 条目、C-08 实时、C-09 度量、C-10 接口。详见**第 13 节**（已拆成 M5.1～M5.4，各自带验收标准）。

---

## 12. 需要你决定的八件事

| 编号 | 事项 | 我的建议 | 影响 |
|------|------|---------|------|
| D-01 | 是否同意本 spec 的总体方向与第一版范围（C-01～C-05、C-07） | 同意 | 决定 M0 从哪天开始 |
| D-02 | G-01 编辑器图片：给设计系统加扩展，还是第一版不允许贴图 | **加扩展**（论坛没图基本不可用），但那是改设计系统，需要你点头 | 影响 C-07 完成度 |
| D-03 | 服务端是否也走「前端同仓」：`apps/api` 还是独立仓库 | **同仓**（类型共享、一次 `npm install`、检测器统一） | 影响仓库结构 |
| D-04 | 列表用 `Pagination` 还是 `InfiniteScroll` | **Pagination**（论坛要能回翻、能分享页码；无限滚动的「回到顶部」在长列表里是灾难） | 影响首页与板块屏 |
| D-05 | 扫描根改为 `["apps/web/src", "apps/preview/src", "src"]` | 同意 | 影响检测器 |
| D-06 | `DS-IMPORT` 分两级白名单，运行时依赖逐条登记 | 同意 | 影响前端能否引路由与数据层 |
| D-07 | 新增 `DS-ASSET` 规则拦外链资源 | 同意 | 把准则十五的「图片」一行变成机器检查 |
| D-08 | G-06 富文本只读渲染怎么做 | **给设计系统加 `RichText` 只读组件**（渲染 sanitize 后的 HTML，套 `.fds-prose`，无编辑器实例） | 影响每一层楼的正文显示；不解决就没法渲染任何已有内容 |

---

## 13. M5 · 后续能力（C-06 / C-08 / C-09 / C-10）

> 本节替代第 11 节末尾的「M5 · 后续能力」占位。四项能力在同一节里定义，但它们**风险等级差别很大**：
> C-06 会改数据模型，C-08 是纯增量，C-09 卡在一个设计系统缺口上，C-10 暴露对外接口。
> 所以下面先列前置条件，再逐项定义，最后给顺序建议与决策清单。

### 13.0 前置条件（已在当前代码里核实）

| # | 事实 | 影响 |
|---|------|------|
| P-01 | `POST /uploads` **已实现**（`files` 表 + 本地存储 + `GET /uploads/*`） | C-06 条目配图、C-10 嵌入卡片可以直接用；正文清洗只放行 `/uploads/` 的 `img` |
| P-02 | `@fastify/rate-limit` **已注册**（`global: false`，公开端点与登录/发信等逐条声明限额；四项限速可在站点设置里调） | 全局关着是有意的：多人共用一个出口 IP 时，全局按 IP 限流会误伤正常用户，而公开端点没有身份，按 IP 是唯一可用的门槛 |
| P-03 | 设计系统**没有任何图表组件**（只有一个 `Progress`） | C-09 的全部可视化方案取决于 D-09 的结论 |
| P-04 | 设计系统已有 `WikiLink`（含 `missing` / `unread` 两种状态）与 `Mention` | C-06 的渲染层不需要新组件 |
| P-05 | 通知轮询当前是 20 秒一次（`useUnreadCount` 的 `refetchInterval`） | C-08 落地后可以降到只在 SSE 断开时兜底 |
| P-06 | 服务端是**单进程**部署，没有 Redis | C-08 的在线状态若用内存存，就不能横向扩容；这一点要写进限制，不能假装它不存在 |
| P-07 | `DELETE /threads/:id`（软删除主题）与 `GET /posts/:id`（单层）**已实现**：`threads.deleted_at` + 全出口过滤（列表、详情、回复、检索、feed、板块统计、成员主页）+ `GET /posts/:id` | 过滤必须逐处补齐，只在列表过滤等于给别的入口留路；隐藏楼层与已删主题对读者一律 404，区分二者反而泄露治理动作 |

### 13.1 C-06 · 知识沉淀：条目与双向链接

**要解决的问题**：论坛里最好的内容会沉下去。一个已经讨论清楚的问题，
下次有人问时还是要重新翻十个主题。条目（entry）是把「散落在多个主题里的结论」
合成一段稳定文字的载体，双链让它之间能互相指路。

**与主题的分工**（这条决定了整个设计，必须写在最前面）：

| | 主题 thread | 条目 entry |
|---|---|---|
| 形态 | 按时间追加的对话，楼层只增不改 | 可反复重写的单篇文档，有版本号 |
| 谁写 | 任何人 | 信任等级 3 或维护者（见 D-10） |
| 变旧 | 越讨论越长，结论埋在中间 | 被编辑取代，历史版本可查 |
| 检索 | 参与 `search_vector` | 参与 `search_vector`（见 D-14） |
| 关联 | 引用块指向某一层 | `entry_sources` 指向若干主题，作为它的素材 |

条目**不是**主题的另一种视图，也**不是**把最佳答案复制一份：
它是人重新写的。所以它需要 `entry_sources` 记录「这段结论是从哪些讨论里来的」，
读者才能回去看原始争论。

#### 表

```sql
create type entry_status as enum ('draft', 'published', 'archived');

create table entries (
  id           uuid primary key default gen_random_uuid(),
  slug         varchar(120) not null unique,        -- /w/:slug，同时是 [[链接]] 的解析键
  title        varchar(200) not null,
  body_html    text not null,                       -- 服务端 sanitize 后
  body_text    text not null,
  body_tokens  text not null default '',            -- jieba，与 threads 同一套函数
  status       entry_status not null default 'draft',
  version      int not null default 1,              -- 每次保存 +1
  created_by   uuid not null references users(id),
  updated_by   uuid references users(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  search_vector tsvector generated always as (
    setweight(to_tsvector('simple', title_tokens), 'A') ||
    setweight(to_tsvector('simple', body_tokens),  'B')
  ) stored
);
create index entries_search     on entries using gin (search_vector);
create index entries_published  on entries (updated_at desc) where status = 'published';
create index entries_slug_trgm  on entries using gin (title gin_trgm_ops);

create table entry_sources (
  entry_id  uuid not null references entries(id) on delete cascade,
  thread_id uuid not null references threads(id) on delete cascade,
  note      text,                                   -- 「这一节的数字来自这个主题」
  primary key (entry_id, thread_id)
);

create table entry_revisions (
  id          uuid primary key default gen_random_uuid(),
  entry_id    uuid not null references entries(id) on delete cascade,
  editor_id   uuid not null references users(id),
  version     int  not null,
  title       varchar(200) not null,
  body_html   text not null,
  created_at  timestamptz not null default now()
);
create index entry_revisions_entry on entry_revisions (entry_id, version desc);
```

#### 双链

语法是 `[[slug]]` 或 `[[slug|显示文字]]`。渲染走设计系统已有的 `WikiLink` 组件：
目标存在 → 正常链接；目标不存在 → `missing`（虚线加下划线），点进去是「创建这个条目」的空页。

写入时解析出链接关系存下来，这样「反链」是一次索引查询而不是全表扫 HTML：

```sql
create type link_source as enum ('entry', 'post');

create table links (
  id              uuid primary key default gen_random_uuid(),
  target_entry_id uuid not null references entries(id) on delete cascade,
  source_type     link_source not null,
  source_entry_id uuid references entries(id) on delete cascade,
  source_post_id  uuid references posts(id) on delete cascade,
  created_at      timestamptz not null default now(),
  -- 恰好一个来源列非空，由数据库保证
  check (
    (source_type = 'entry' and source_entry_id is not null and source_post_id is null) or
    (source_type = 'post'  and source_post_id  is not null and source_entry_id is null)
  )
);
create unique index links_entry_unique on links (target_entry_id, source_entry_id)
  where source_type = 'entry';
create unique index links_post_unique  on links (target_entry_id, source_post_id)
  where source_type = 'post';
create index links_source_entry on links (source_entry_id) where source_type = 'entry';
create index links_source_post  on links (source_post_id)  where source_type = 'post';
```

> **怎么抽链接**：`[[...]]` 是我们自己的行内语法，用正则扫是合理的；
> 但它嵌在 HTML 里，而 HTML 是成熟格式（准则十三）——**不许用正则去扒标签边界**。
> 做法：用 `parse5` 把 sanitize 后的 HTML 解析成树，遍历文本节点，再对文本节点跑 `\[\[([^\]|]+)(?:\|([^\]]+))?\]\]`。
> `parse5` 是 API 侧依赖，不受准则十的 UI 白名单限制（准则十二：UI 只认设计系统，其余认成熟库）。
> 主题的正文里出现 `[[...]]` 时同样抽链接并渲染成 `WikiLink` —— 这样条目和讨论能互相引用。

#### 端点

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/entries?cursor=&tag=&sort=updated\|title` | 已发布条目列表 |
| GET | `/entries/:slug` | 条目详情 + 反链 + 素材主题 |
| POST | `/entries` | `{title, slug, bodyHtml, sourceThreadIds[]}`，权限见 D-10 |
| PATCH | `/entries/:slug` | 改标题 / 正文 / 素材，写 `entry_revisions`，`version + 1` |
| DELETE | `/entries/:slug` | 软删除（`status = archived`），不物理删 |
| GET | `/entries/:slug/revisions` | 版本历史 |
| GET | `/entries/:slug/backlinks` | 反链（哪些条目与楼层指向它） |

#### 屏幕

| 路由 | 屏幕 | 设计系统组件 |
|------|------|------------|
| `/insights` | 度量（仅维护者） | `Card` 族（数字卡）、`Progress`（健康分与回复率）、`Table` 族（逐日序列与板块对比）、`Segmented`（7/30/90 天）、`Badge`（正负差额）、`Skeleton`、`EmptyState` |
| `/w` | 条目列表 | `Tabs`（全部/我参与过）、`ListCard` + `Badge`（草稿/已发布）、`RelativeTime`、`Pagination`、`EmptyState` |
| `/w/:slug` | 条目详情 | `Breadcrumb` 族、`Badge`、`.fds-prose` 正文、`Card`（素材来源列表）、`ListCard`（反链）、`Segmented`（正文/历史/反链）、`Button`（编辑）、`Skeleton` |
| `/w/:slug/edit` | 编辑条目 | `Field` 族、`Input`（标题、slug）、`RichTextEditor`、`Select`（素材主题多选用 `DropdownMenuCheckboxItem`）、`Banner`（未保存提醒）、`ConfirmDialog`（离开确认） |

> 缺口检查：这一屏需要的组件**全部存在**（`WikiLink` 已在设计系统里）。不需要新增组件。

### 13.2 C-08 · 实时更新与在线状态

**要解决的问题**：现在的未读角标靠 20 秒轮询。一个正在对话的帖子里，
对方回完要等最多 20 秒才看见。C-08 把这个延迟降到「对方回车之后的一瞬间」。

#### 传输方式：SSE，不是 WebSocket

| | SSE | WebSocket |
|---|---|---|
| 方向 | 服务端 → 客户端单向 | 双向 |
| 我们需要的 | 只有单向（推送通知与新楼层） | 双向用不上 |
| 浏览器重连 | `EventSource` 内置，带 `Last-Event-ID` 断点续传 | 自己写重连与心跳 |
| 服务端实现 | 一个普通 HTTP 响应流，不加依赖 | 要 `@fastify/websocket` 或 `ws` |
| 经过反向代理 | 只要不停缓冲就行 | 要 upgrade 头，配置更容易出问题 |

结论：**用 SSE**。这不是「省事」，是我们只需要单向流，而双向的复杂度换不来任何东西。

#### 端点

```
GET /api/events             -- text/event-stream，需登录
```

事件类型：

| event | data | 触发时机 |
|-------|------|---------|
| `notification` | `{unread: number, item?: NotificationItem}` | 有新通知；`item` 只在收件箱屏展开时带上 |
| `post` | `{threadId, postId, floor, author: {handle, displayName}}` | 订阅的主题有新楼层 |
| `presence` | `{online: string[]}` | 在线名单变化（handle 数组，最多 200 个） |
| `ping` | `{}` | 每 25 秒一次，防止中间设备掐断空闲连接 |

实现要点（写进代码注释，不要只在文档里）：

- 响应头：`Content-Type: text/event-stream`、`Cache-Control: no-cache, no-transform`、`X-Accel-Buffering: no`（后者是 nginx 不缓冲的关键，漏了它前端会一次收到一大坨）。
- 每条连接持有 `reply.raw`，进程内维护 `Map<userId, Set<reply>>`。用户关页面 → `request.raw.on("close")` 清理。
- 写入失败（客户端已断）时要 `try/catch` 并清理，否则一个死连接会一直留在 Map 里，每次广播都抛一次。
- **单进程限制**：连接表在内存里，多实例部署时各自只知道自己那部分连接。要横向扩容必须换成 Postgres `LISTEN/NOTIFY` 或 Redis。这一条写进 README 的「已知限制」，**不假装它是可扩容方案**。

#### 在线状态

SSE 连接本身就是在线信号：连上 → 记 `now`；断开 → 从表里移除。再加一层 60 秒 TTL，防止半死连接（进程被杀、网络黑洞）把某人永久显示成在线。

渲染：`Avatar` 外层套一个 `relative` 容器 + 右下角绝对定位的 `size-2 rounded-full bg-success` 圆点。
这和顶栏通知铃的红点是同一个做法（已验证），**不需要新组件**。

#### 前端

- `apps/web/src/features/realtime/provider.tsx`：`useEffect` 里建 `EventSource("/api/events")`，组件卸载时 `close()`。
- 收到 `notification` → 写 `["unread-count"]` 缓存 + 失效 `["notifications"]`；收到 `post` → 失效对应的 `["thread", id]`。
- **断开时降级到轮询**：`EventSource` 的 `onerror` 里把 `refetchInterval` 从关闭切回 20 秒。SSE 挂了不能等于「实时功能消失」。
- 未登录不建连接。

### 13.3 C-09 · 社区健康度度量

**要解决的问题**：判断这个社区是在变好还是在慢慢死掉。
「帖子多」不等于健康 —— 一个只有提问没有人回答的板块，帖子数会很好看。

#### 指标（每个都要能回答一个具体问题）

| 指标 | 定义 | 回答什么问题 |
|------|------|------------|
| 日活 / 周活 / 月活 | 当天有过 `posts` 或登录的去重用户 | 还有多少人在 |
| **回复率** | 有 ≥1 条回复的主题 / 当天新主题 | 提问有没有人接 |
| **首回复中位数** | 新主题到第一条他人回复的分钟数中位数 | 等多久才有人理 |
| 解决率 | 被采纳最佳答案的主题 / 已结束讨论 | 问题有没有闭环 |
| 新成员留存 | 注册 7 天后仍有发言的比例 | 新人留不留得住 |
| 沉默率 | 0 回复且超过 7 天的主题占比 | 有多少人问了没人管 |
| 治理负载 | 当日新举报数、平均处置小时数 | 维护者是不是忙不过来 |

#### 存储：每日快照，不是实时算

```sql
create table metrics_daily (
  day              date primary key,
  new_threads      int not null default 0,
  new_posts        int not null default 0,
  new_users        int not null default 0,
  active_users     int not null default 0,
  replied_threads  int not null default 0,
  solved_threads   int not null default 0,
  reports_opened   int not null default 0,
  reports_resolved int not null default 0,
  median_first_reply_minutes numeric(10,2),
  computed_at      timestamptz not null default now()
);
```

每天算一次，用 `update ... on conflict (day) do update` 幂等写入（**可重跑是硬要求**：
算错了要能重算，而不是先删表再来一遍）。

> 为什么不建物化视图：物化视图的刷新是「全量重算 + 换表」，
> 而这里需要的是「补齐某一天的快照」。前者在数据量大之后会锁住查询，后者只是一条 upsert。

#### 健康分

和信任等级一样，**必须是一个可单测的纯函数**：

```
base  = 50
      + 回复率      × 35
      + 解决率      × 15
score = base
      - 沉默率      × 30                          // 没人理的提问最伤社区
      - max(0, 首回复中位数 - 120 分钟) / 60 × 2   // 超过 2 小时开始扣分
```

输入是 `metrics_daily` 的一行加窗口聚合，输出 0–100。
**不放进数据库**（它是一个会变的判断，不是事实），只在接口里算。

> **与最初写法的偏差（实现时由单测发现，已改）**：原式是
> `100 - 沉默率×30 + 回复率×20 + 解决率×10`，两处问题：
> ① 满分 130，夹到 100 后扣分被完全吃掉 —— 「健康社区 + 首回复四小时」仍是 100 分，指标失去区分度；
> ② 基线若取 70，最差情况仍有 10.7 分，归不了零。
> 现改为「先算 base 再扣分、基线 50 + 加分 35/15」，**满分正好 100、三项全崩正好 0**、缺数据落 50（中性）。
> 权重比例未变（回复率仍是解决率的两倍多）。单测见 `tests/metrics-health.test.mjs`。

#### 端点

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/metrics/overview?range=7d\|30d\|90d` | 区间汇总 + 健康分 + 与上一区间对比 |
| GET | `/metrics/series?metric=active_users&range=30d` | 逐日序列（给图或表用） |
| GET | `/metrics/boards` | 各板块的回复率与沉默率 |

#### 屏幕：`/insights`（仅维护者）

**这是唯一被设计系统卡住的一项。** 见 D-09。

若采纳建议（不做图表）：

| 区块 | 组件 |
|------|------|
| 顶部四张数字卡 | `Card` 族，数值用 `font-mono text-3xl tabular-nums` |
| 健康分 | `Progress`（`size="md"`）+ 分值 + 一句话结论 |
| 逐日序列 | `Table` 族：日期 / 数值 / 与昨日差额（用 `Badge` 标正负） |
| 板块对比 | `Table` 族 + 每行一个 `Progress`（回复率） |
| 时间范围 | `Segmented`（7 天 / 30 天 / 90 天） |

这套组合能表达「趋势」—— 逐日表格里正负差额一眼能看出走向，
而折线图多的那点信息量，换的是一个设计系统级的新依赖。

### 13.4 C-10 · 对外接口与可嵌入性

**要解决的问题**：把论坛的内容带到站外 —— 让别人的 RSS 阅读器能订阅，
让别的页面能嵌一个只读的主题卡片，让第三方能只读地取数据。

#### 13.4.1 公开只读接口

前缀 `/api/public`，**不需要登录**，但要限流（P-02 的限流已注册，限额见 6.2）：

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/public/boards` | 板块列表 |
| GET | `/public/threads?board=&sort=&cursor=` | 主题列表（与内网同一套游标分页） |
| GET | `/public/threads/:id` | 主题 + 前 20 层（**只返回 `state = visible` 的楼层**） |
| GET | `/public/entries` / `/public/entries/:slug` | 条目（C-06 落地后） |
| GET | `/public/stats` | 总量：主题数 / 回复数 / 成员数（给嵌入页脚用） |

规则：

- **只读，只出现在白名单里的字段**。不返回邮箱、`passwordHash`、session、审计、举报。
- 速率限制：默认 60 次/分钟/IP，`/public/threads/:id` 单独 30 次/分钟（它最重）。超限 429 `rate_limited`。
- 响应带 `X-RateLimit-Limit` / `X-RateLimit-Remaining` / `X-RateLimit-Reset`。
- `Cache-Control: public, max-age=60`，让 CDN 与浏览器都能缓存。
- 不提供写接口，也就**不需要 API key**（见 D-12）。

#### 13.4.2 Atom 订阅

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/feed.atom` | 全站最新主题 |
| GET | `/b/:slug/feed.atom` | 单板块 |

> **Atom 是 XML，是成熟格式**（准则十三）。**不许手写字符串拼接**——
> 一个没转义的 `&` 就能让整份 feed 在阅读器里解析失败，而这类错误只在别人的客户端里出现。
> 用 `feed` 这个库（npm 上维护活跃、只做这一件事），它负责转义、日期格式与 `atom:link` 自引用。

缓存：`Cache-Control: public, max-age=300`。只在有新主题时变化，5 分钟足够。

#### 13.4.3 嵌入页

| 路由 | 说明 |
|------|------|
| `/embed/t/:id` | 一个主题的只读紧凑视图，专给 `iframe` 用 |

规则：

- **不套外壳**（和 `/login` 同一个机制：`BARE_PATHS`）。嵌入方要的是一张卡片，不是我们的侧栏。
- 只读：没有回复框、没有点赞、没有编辑。点标题在**新标签**打开完整页。
- 高度自适应：`postMessage({type: "tiez:height", height})` 给父页面，父页面自己设 `iframe` 高度。文档里给出 6 行宿主代码。
- 安全：响应头 `Content-Security-Policy: frame-ancestors *`（只放开「谁能嵌我」，不放开脚本）；**不允许嵌第三方脚本**（准则十五）。
- 不带追踪参数，不要求登录。

宿主用法（写进 README）：

```html
<iframe src="https://你的域名/embed/t/64e8d4a6-..." 
        style="width:100%;border:0" scrolling="no" loading="lazy"></iframe>
<script>
  addEventListener("message", (e) => {
    if (e.data?.type === "tiez:height") {
      document.querySelector("iframe").style.height = e.data.height + "px";
    }
  });
</script>
```

### 13.5 缺口台账增补

| ID | 缺什么 | 用在哪 | 处置 |
|----|--------|--------|------|
| G-09 | 图表（折线 / 柱 / 迷你趋势） | C-09 | **需要你决定**（D-09）。建议第一版不做，用 `Table` + `Progress` + `Badge` 表达趋势 |
| G-10 | 时间线 / 活动流 | C-09 的「最近发生」 | 不是缺口：`ListCard` + `RelativeTime` + `Avatar` 可组合 |
| G-11 | 在线状态指示 | C-08 | 不是缺口：`Avatar` 外套 `relative` + 绝对定位圆点（顶栏红点已用同法验证） |
| G-12 | 代码块高亮的 shiki 主题 | C-06 条目正文 | 沿用 G-05 的结论：`css-variables` 主题映射到现有 token |
| G-13 | 条目编辑器的「链接到条目」选择器 | C-06 编辑页 | 不是缺口：`Popover` + `Input` + `ListCard` 组合，或直接用 `[[` 手输 |
| G-14 | 嵌入卡片 | C-10 | 不是缺口：复用主题详情的 `Card` + `.fds-prose`，去掉交互 |

### 13.6 需要你决定的事（D-09 ~ D-14）

| 编号 | 事项 | 结论 | 状态 | 影响 |
|------|------|------|:----:|------|
| D-09 | **C-09 的图表怎么办** | **不做图表**（用户已定）。用数字卡 + `Table` 逐日序列 + 正负差额 `Badge` + `Progress` 条形 | ✅ **已定** | C-09 不动设计系统、不引图表库 |
| D-10 | C-06 谁能写条目 | **信任等级 3 或 moderator/admin** | 待定 | 条目会被当成「官方结论」，门槛低于编辑权限会失控 |
| D-11 | C-08 用 SSE 还是 WebSocket | **SSE** | 待定 | 决定服务端要不要加 `@fastify/websocket` 依赖 |
| D-12 | C-10 是否需要 API key | **第一版不需要**，只按 IP 限流 | 待定 | 要 key 就得加一张表 + 管理界面，成本与实际需求不成正比 |
| D-13 | **四项的先后顺序** | **C-08 → C-10 → C-09 → C-06** | 待定 | 决定下一步做哪个 |
| D-14 | 条目是否进全局检索 | **进**，但结果里用 `Badge` 区分「条目」与「讨论」 | 待定 | 不进检索的话条目几乎不会被发现 |

**已定的两项**（用户 2026-11-14 决定）：

- **D-09 不做图表**。C-09 的 `/insights` 用数字卡 + 逐日表格 + `Progress`，不新增任何设计系统组件、不引任何图表库。
- **`POST /uploads` 已实现**（2026-11-14 起）：本地存储提供者 + `files` 表 + 公开取图；`RichTextEditor` 拿到 Image 扩展与插图按钮，上传逻辑留在应用层。S3 之类的对象存储还没接，`files.provider` 已留好那一列。

**关于 D-09 的展开**（这是唯一一个「必须改设计系统或引库」的选择）：

- **加图元到设计系统**：要设计 `Bar` / `Sparkline` / `ChartAxis` 三个组件，还要定义一套图表配色 token、坐标轴间距、空数据态、暗色适配。这是以「天」计的工作量，而它服务的是**一个只有维护者会看的页面**。
- **批准引图表库**（如 `recharts`）：直接违反准则十的 UI 封闭白名单。而且图表库必然带来自己的一套颜色与字号，等于在页面上开了第二个视觉来源 —— 这正是准则十五要防的那件事。
- **不做图表**：用逐日表格 + 正负差额 `Badge` + `Progress` 条形。趋势能看出来，视觉来源仍然只有一个。

所以我建议第三条。**但不是替你决定**：如果你想要真正的折线图，我会按第一条走（补设计系统），而不是引库。

**关于 D-13 的展开**（为什么不是按 C 编号顺序）：

1. **C-08 先做**，因为它把一个已经存在但体验差的东西（20 秒轮询）变好，风险最低，而且它给后面的 C-09 提供「实时在线数」这个指标。
2. **C-10 第二**，它只是把已有数据换个只读出口，同时把 P-02（限流）补上 —— 限流补完之后，前面所有接口都受益。
3. **C-09 第三**，它依赖至少四周的 `metrics_daily` 数据；先上线采集，数据攒起来之后再做界面，比反过来更合理。
4. **C-06 最后**，它是唯一动数据模型、且需要长期编辑维护的一项。等社区真的有内容、真的出现「同一个问题被问三次」时再建条目，比现在就建一个空条目区更有意义。

### 13.7 里程碑与验收

#### M5.1 · 实时（C-08）

- `GET /api/events`（SSE）+ 四类事件 + 25 秒 ping
- 在线状态（SSE 连接 + 60 秒 TTL）
- 前端 `RealtimeProvider`，断线降级回轮询
- `/notifications` 页与主题详情页接实时

**验收**：A 窗口发帖，B 窗口不刷新，**2 秒内**出现新楼层与未读角标 +1；
把 API 进程杀掉，前端在 30 秒内自动降级为轮询（网络面板能看到 20 秒一次的 `unread-count`），进程恢复后重新走 SSE。

#### M5.2 · 对外接口与嵌入（C-10）

- 注册 `@fastify/rate-limit`，`/api/public/*` 全部限流
- 五个公开只读端点 + `Cache-Control` + `X-RateLimit-*`
- `/feed.atom` 与 `/b/:slug/feed.atom`（用 `feed` 库）
- `/embed/t/:id` 嵌入页 + `postMessage` 高度自适应

**验收**：
- 未登录 `curl /api/public/threads` 返回 200 且**响应里不含 `email`、`passwordHash`、任何 session 字段**（用 `grep` 断言）。
- 61 次/分钟的请求里最后几次返回 429 `rate_limited`。
- `/feed.atom` 通过 [W3C Feed Validator](https://validator.w3.org/feed/) 校验无错误。
- 一个空白 HTML 文件里嵌 `/embed/t/:id`，主题内容完整显示、没有侧栏、高度自适应。

#### M5.3 · 度量（C-09）

- `metrics_daily` 表 + 幂等日报任务 + `metrics` 模块
- 健康分纯函数 + 单测
- `/insights` 屏幕（方案依 D-09）

**验收**：
- 健康分函数的单测覆盖 0 分、100 分、缺数据（`null` 中位数）三种输入。
- 日报任务连跑两次，`metrics_daily` 行数不变（幂等）。
- `/insights` 不出现任何图表库的 import（`grep` 断言），也不出现第二个颜色来源。

#### M5.4 · 条目（C-06）

- `entries` / `entry_sources` / `entry_revisions` / `links` 四张表 + 迁移
- `parse5` 抽 `[[...]]`，写入时落 `links`，主题正文同样处理
- 七个端点 + 三屏（列表 / 详情 / 编辑）
- 反链与「缺失链接」两种状态（用 `WikiLink` 的 `missing`）

**验收**：
- 在条目 A 里写 `[[b]]`，条目 B 的反链里出现 A；把 B 删掉（archive），A 里的链接变成 `missing` 样式。
- 编辑条目三次，`entry_revisions` 有三条，`version` 为 4。
- 主题正文里写 `[[b]]`，楼层渲染成 `WikiLink` 而不是字面量。

每个里程碑结束时仍然必须同时满足：`npm run check` 0、`npm run typecheck` 0、`npm test` 全绿。

### 13.8 新增依赖台账（按 D-09 ~ D-14 的结论才生效）

| 包 | 用在哪 | 归属 | 为什么要引入 |
|----|--------|------|------------|
| `feed` | Atom 生成 | `apps/api` | XML 是成熟格式，手写拼接违反准则十三（一次转义漏掉就整份 feed 失效） |
| `parse5` | 抽 `[[...]]` | `apps/api` | HTML 是成熟格式，用解析器遍历文本节点，不写正则扒标签 |
| `@fastify/rate-limit` | 公开接口限流 | `apps/api` | **已在 package.json 里，只是没注册**（P-02） |

> `feed` 与 `parse5` 只在 M5.2 / M5.4 落地时才安装，且都属于 API 侧依赖 ——
> **不影响准则十的 UI 白名单**（那张表只有 `@flygeon/design-system` 与 `lucide-react`，永不扩表）。

---

## 附录 A · 与开发准则的对应

| 准则 | 在本文档里落在哪 |
|------|----------------|
| 十（设计系统唯一来源） | 第 7 节组件映射表、第 8 节落地细则 |
| 十一（写完必跑检测） | 第 11 节每个里程碑的验收条件 |
| 十二（用库不要造轮子） | 第 4 节全部选型；第 5.5 节分词、第 6 节文件类型判定 |
| 十三（禁止手写 parser） | 5.5（不自己切词）、6.2 上传（不自己读魔数） |
| 十四（禁止程序化改代码） | 全部实现过程 |
| 十五（缺组件上报） | 第 9 节缺口台账 |

## 附录 B · 术语

| 词 | 含义 |
|----|------|
| 主题 / thread | 一个讨论串，含标题、首楼、若干回复 |
| 楼层 / post | 主题内的一条内容；首楼是楼层 1 |
| 楼中楼 | 对某层楼主的直接回复，`reply_to_id` |
| 引用 | 引用他人楼层，渲染成块，`quote_post_id` |
| 最佳答案 | 作者或维护者标记的一层楼，主题因此「已解决」 |
| 收件箱 | 通知列表，四类事件统一入口 |
| 治理台 | 举报队列与操作日志的界面 |
| 条目 / entry | 由人重写的稳定文档，可被 `[[双链]]` 引用；与主题是两种东西 |
| 双链 | `[[slug]]` 语法的内部链接；目标不存在时渲染成 missing 状态 |
| 反链 | 哪些条目或楼层指向了当前条目 |
| SSE | Server-Sent Events，服务端到客户端的单向流 |
| 健康分 | 由沉默率、回复率、解决率、首回复中位数算出的 0–100 分，不落库 |
