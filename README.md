# Tiez

自托管的论坛：主题与楼层、板块、全文检索、条目与双链、通知、私信、举报与审计，以及一套跟着仓库走的设计系统——应用层 UI 只从 `@flygeon/design-system` 来，没有第二个来源。

- **账号**：注册（开放 / 邀请 / 关闭三态）、登录、邮箱验证、改邮箱要重新验证、找回密码；第三方登录（GitHub 与通用 OIDC）；通行密钥（WebAuthn）。
- **内容**：主题 / 楼层 / 引用 / 最佳答案、板块与版主、标签、富文本、上传与清洗、RSS、单主题嵌入卡片。
- **检索**：`@node-rs/jieba` 分词 + PostgreSQL `tsvector` 生成列，中文按词命中；高亮片段在 Node 侧拼，不用 `ts_headline`。
- **治理**：举报队列、隐藏楼层、禁言、审计日志（只增不改）、权限组、头衔、信任等级。
- **运维**：53 项站点设置（含 SMTP、OAuth、通行密钥），敏感值加密落库；整站配置导出 / 导入。

## 技术栈

| 层 | 选型 |
|---|---|
| 服务端 | Fastify 5、Drizzle ORM、PostgreSQL 16、`@node-rs/argon2` |
| 前端 | Preact、preact-iso、`@tanstack/preact-query` |
| UI | 本仓库的 `packages/design-system`（token + 组件，Tailwind 只做工具类） |
| 测试 | `node:test` + `app.inject`（进程内跑完整路由栈，不占端口） |

## 目录

```
packages/design-system/       @flygeon/design-system —— 组件、token、样式（UI 唯一来源）
apps/preview/                 设计预览（静态样本，不接数据）
apps/web/                     前端（Preact）
apps/api/                     服务端（Fastify）
scripts/check-compliance.mjs  设计系统遵守检测器
tests/                        集成测试与检测器夹具
spec.md                       规格说明（数据模型、HTTP 接口、屏幕映射、验收）
```

## 快速开始

需要 Node.js ≥ 22.18（类型剥离直接跑 TS）与 Docker（仅用于起 PostgreSQL）。

```bash
git clone https://github.com/Flygeon/tiez.git
cd tiez
npm ci

docker compose up -d                 # PostgreSQL 16，账号/库都是 tiez
cp apps/api/.env.example apps/api/.env

npm run db:migrate                   # 建扩展 + 应用迁移（幂等）
npm run db:seed                      # 可选：示例板块、主题与用户
npm run dev                          # API :9179，前端 :9178
```

打开 http://localhost:9178 。前端所有请求写 `/api/...` 相对路径，由 Vite proxy 转到 API 进程——浏览器眼里永远同源，不触发 CORS 预检，cookie 同站。

**建第一个管理员**：注册一个账号，然后把它提成 admin（种子用户不能登录，密码是占位串）：

```bash
psql postgres://tiez:tiez@127.0.0.1:5432/tiez \
  -c "update users set role = 'admin' where handle = '你的用户名';"
```

如果本机 5432 已被占用，改 `docker-compose.yml` 的端口映射，并同步 `DATABASE_URL`。

## 命令

```bash
npm run dev          # API 与前端并行（concurrently）
npm run dev:api      # 只起 API（:9179）
npm run dev:web      # 只起前端（:9178）
npm run dev:preview  # 设计预览（:5199）

npm run check        # 设计系统遵守检测，退出码 0 = 通过
npm run check:json   # 机器可读输出
npm run typecheck    # 所有 workspace 一起
npm test             # 全量集成测试（需 PostgreSQL，且已跑迁移与 seed）

npm run db:migrate   # 应用迁移（先建 pg_trgm 扩展，再跑 drizzle；可重复执行）
npm run db:seed      # 灌开发数据（会清空业务表后重灌）
npm run db:generate  # 从 schema 生成迁移（注意：本仓库 0026 起有手写迁移，见 spec.md）
npm run build        # 构建全部 workspace
```

## 配置

全部环境变量见 [`apps/api/.env.example`](apps/api/.env.example)，复制成 `apps/api/.env` 即可，启动时自动读取。生产环境至少要显式设置：

- `DATABASE_URL`、`WEB_ORIGIN`、`PUBLIC_API_URL`
- `SESSION_SECRET`（≥16 字符，生产缺失会直接启动失败）
- `SETTINGS_SECRET`（可选；不设则回退 `SESSION_SECRET`，但轮换会话密钥会连带让后台已加密的第三方凭据失效）

SMTP、第三方登录、通行密钥**优先读后台「设置」**，环境变量只在库里没有对应值时兜底：升级前靠 env 的部署不用改配置。改完这三类配置需要重启后端（OAuth 路由在启动时装配），后台会明确提示。

## 约定

应用层只允许使用设计系统组件、语义颜色 token、4px 间距刻度；第三方依赖只认设计系统、`lucide-react` 与白名单里的运行时库（列在 `scripts/check-compliance.mjs`）。

**每次改完必须执行 `npm run check`，退出码非 0 视为未完成。**

## 检测器用法

```bash
node scripts/check-compliance.mjs                    # 默认扫 apps/web、apps/preview 与根 src/（apps/api 不在范围内）
node scripts/check-compliance.mjs --roots apps/web   # 指定目录，可逗号分隔多个
node scripts/check-compliance.mjs --json             # 机器可读
node scripts/check-compliance.mjs --help
```

输出形如 `✗ DS-SPACING src/App.tsx:12:20 间距刻度不合规 "p-13"…`，下一行是违规源码。

检测器会先剥离注释再匹配，因此注释里写的违规样例不会被误报，行号仍与原文一致。**不要为了让它通过而改脚本、加豁免注释或挪文件**——判定为误报时停下来问用户。

## 检测器自测

```bash
npm test    # 全量用例里含检测器夹具：pass 夹具 0 违规、fail 夹具 11 条规则全覆盖、行号准确、无源码时不报错
```

夹具在 `tests/fixtures/pass/` 与 `tests/fixtures/fail/`，可直接用 `--roots` 单独跑来看规则效果。

## 设计预览

`apps/preview` 是设计系统能拼出的论坛形态，用来在写业务代码前先看效果。它不接数据、不发请求，全部内容来自 `src/data.ts` 的静态样本。

```bash
cd apps/preview
npx vite            # http://localhost:5199
```

| 路由 | 屏幕 |
|------|------|
| `?screen=home` | 主题列表：侧栏 + 列表 + 右栏，Tabs 过滤、排序菜单、密度切换、精选卡片区 |
| `?screen=topic` | 主题详情：面包屑、正文、最佳答案、18 条回复、回复输入 |
| `?screen=compose` | 发帖：标题、富文本编辑器（自带工具条）、分类、开关设置、标签 |
| `?screen=capabilities` | 能力清单：12 项能力分级、依赖与覆盖度、待补组件 |

加 `&theme=dark` 看暗色。预览应用同样受 `npm run check` 约束。

## 已实现的屏幕

| 路由 | 屏幕 | 说明 |
|------|------|------|
| `/` | 首页 | 主题列表（单张大卡片 + 虚线分隔）、Tabs 筛选、排序、密度、无限滚动 |
| `/b/:slug` | 板块 | 面包屑 + 板块简介 + 同款列表 |
| `/t/:id` | 主题详情 | 楼层、引用块、最佳答案、点赞、编辑/删除、四档订阅、快速回复；作者与维护者可改标题与标签，也可删除整个主题 |
| `/new` | 发帖 | 板块选择、标题、标签、富文本编辑器（设计系统自带工具条）、吸底操作条 |
| `/login` `/register` | 登录/注册 | 不套外壳（还没有身份），字段级错误回显，第三方登录与通行密钥入口 |
| `/forgot-password` `/reset-password` | 找回密码 | 邮件里的令牌一次性有效，改完踢掉所有会话 |
| `/verify-email` `/confirm-email` | 验证邮箱 / 确认改绑 | 打开即核销令牌，成功与失效各有明确落地页 |
| `/search` | 搜索 | 相关度/最新排序、`<mark>` 高亮片段、无限滚动 |
| `/notifications` | 通知 | 全部/未读、标读、全部标读，侧栏与顶栏未读角标 |
| `/moderation` | 治理台 | 举报队列（隐藏楼层 / 接受 / 驳回，目标可跳到被举报楼层）+ 审计日志，仅维护者 |
| `/embed/t/:id` | 嵌入卡片 | 只读紧凑视图，不套外壳，高度经 `postMessage` 报给宿主 |
| `/w`、`/w/new`、`/w/:slug`、`/w/:slug/edit` | 条目 | 稳定文档 + 版本历史 + 双链与反链，信任等级 3 或维护者可写 |
| `/insights` | 度量 | 健康分、数字卡、逐日表格、板块回复率，仅维护者 |
| `/u/:handle` | 成员主页 | 公开资料 + 贡献统计 + 发起的主题 |
| `/messages` `/messages/:handle` | 私信 | 会话列表与对话，支持从成员主页直接发起 |
| `/wallet` | 积分 | 余额、收支流水与积分规则 |
| `/settings` | 个人设置 | 改显示名 / 简介、选头衔、改密码（会踢掉其它会话）、登录设备（踢单条 / 踢掉其它全部）、邮箱改绑、通行密钥、第三方账号绑定 |
| `/admin` | 管理后台 | 十一个页签：成员与角色、头衔、权限组、邀请码、板块、标签、积分、信任等级、站点设置、后台权限、审计日志；按 `admin:*` 逐项开放 |

## 检索是怎么做的

`tsvector` 的内置解析器不切中文，所以分词在 Node 侧用 `@node-rs/jieba` 做完再存进 `threads.title_tokens` / `body_tokens`，`search_vector` 是这两列的生成列（标题权重 A、正文 B），查询串走同一套分词器切完再交给 `websearch_to_tsquery('simple', …)`。

**高亮不在数据库里做**：`ts_headline` 按空白切词，连续中文里没有可标的位置（实测返回的片段里一个 `<mark>` 都没有）。片段在 `apps/api/src/lib/highlight.ts` 里拼，用分词结果找出命中位置、逐个包 `<mark>` 并转义。

## 导航完整性

侧栏只放**真实存在的路由**。早先有「最新 / 我参与的 / 标签」三项，它们是设计预览稿的占位、spec 7.1 里没有对应页面，点下去全是 404——现已删除。一个导航项只要存在用户就会点，点了 404 比没有这一项更糟。

楼层编辑没有独立路由（`/p/:id/edit`）：它在主题详情页以 Dialog 完成。单独开一页会把用户从讨论上下文里带走，这是对 spec 的有意偏离，已记录在 spec 7.1。

## 条目与双链

条目（entry）和主题是两种东西：主题是按时间追加的对话，楼层只增不改；条目是可以反复重写的单篇文档，每次保存 `version + 1` 并留一条快照。它**不是**把最佳答案复制一份——是人重新写的，所以用 `entry_sources` 记录「这段结论来自哪些讨论」。

双链语法 `[[slug]]` 或 `[[slug|显示文字]]`：

- **写入时**用 `parse5` 解析 HTML，只对**文本节点**匹配，并跳过 `<code>` / `<pre>`（代码里的 `[[x]]` 是示例）。解析出的关系存进 `links` 表，反链就是一次索引查询。
- **渲染时**用浏览器原生 `DOMParser` 做同样的事。不用正则切 HTML——它在属性值和注释上会误伤。
- 目标不存在时渲染成虚线下划线的 missing 样式，点进去是创建页。

> `links` 表的「恰好一个来源列非空」由 CHECK 约束保证，不由应用层保证：手写 insert 或迁移脚本都可能留下孤儿行。

## 度量

`/insights` 只有维护者能看。**没有图表**（D-09 的决定）：用数字卡 + 逐日表格 + 正负差额 `Badge` + `Progress` 条形。折线图能表达的趋势，逐日表格的差额列一样能看出来，而为了它要往设计系统加一套图表组件，或者引入一个自带视觉风格的图表库——后者等于开第二个视觉来源。

健康分是**纯函数**（`apps/api/src/modules/metrics/health.ts`），不落库、可穷举单测：

```
base  = 50 + 回复率×35 + 解决率×15
score = base - 沉默率×30 - max(0, 首回复中位数-120)/60×2
```

满分正好 100、三项全崩正好 0、缺数据落 50（中性）。指标每天算一次，用 upsert 幂等写入——**可重跑是硬要求**，算错了要能原地重算。

## 测试

`tests/` 下共 30 个文件、266 条用例。两个纯函数文件（`compliance` 遵守检测器、`metrics-health` 健康分）不需要数据库；其余全部通过 `app.inject` 在进程内跑完整路由栈——真 CSRF 钩子、真鉴权、真错误处理，不起 HTTP 服务也不占端口，自己建账号、跑完清理；但依赖 `db:seed` 提供的板块与标签基础数据（所以跑测试前要迁移 + seed）。

覆盖：权限矩阵与 CSRF、站点设置与公开配置、后台权限授予、权限组与内置组约束、头衔解锁与手选、成员管理与审计、邀请码、账号会话、管理员重置密码、邮件通道（找回密码与邮箱验证）、举报链路、主题编辑与软删除、板块版主、标签整理、上传与正文清洗、私信与屏蔽、信任等级、条目进检索。

```bash
npm run db:migrate    # 除两个纯函数文件外都需要数据库；至少要有迁移
npm test
```

测试共用一个 Postgres，所以 `npm test` 带 `--test-concurrency=1`：并行跑会让两个文件互相覆盖站点设置这类全局状态。

清理用的是软删除：`audit_logs` 有触发器禁止 UPDATE/DELETE，而 `actor_id` 外键是 `restrict` —— 有审计记录的账号**不可能**被物理删除。这不是缺陷，审计的意义就是「谁做过什么」不能抹掉。清账号走 `status = 'deleted'`。

## 权限与角色

四个角色 + 信任等级 0–3，判定**只在服务端发生**（前端拿到的 `capabilities` 只决定按钮显隐）。角色在库里就是四个**内置权限组**：组上的权限可以改，但「谁是成员」仍由 `users.role` 决定。

| 角色 | 能做什么 |
|------|---------|
| `member` | 发帖回复、管理自己的内容 |
| `veteran` | 同上，另可采纳非自己主题的答案 |
| `moderator` | 治理台：隐藏楼层、禁言/解封、处置举报、看审计；主题页可置顶/精华/锁定 |
| `admin` | 以上全部 + 管理后台全部五项（成员与角色、板块、标签、站点设置、后台权限）+ 邀请码与审计清理 + **删除账号** |

治理台（`/moderation`）与管理后台（`/admin`）**分开**：一个能禁言的人不该同时能改角色。

信任等级 0–3 不是一个装饰字段，它决定「能不能上传图片、能不能写条目」，也决定 3 级时自动成为 `veteran`。门槛默认值由迁移 `0025_trust_rules.sql` 种进 `trust_rules` 表（后台「信任等级」页签可改），判定入口是 `apps/api/src/modules/user/trust.ts` 的 `evaluateTrustRules`：

| 等级 | 门槛 |
|------|------|
| 1 | 发 5 帖 **或** 收 3 个赞 |
| 2 | 发 25 帖、收 15 个赞、注册满 7 天 |
| 3 | 发 100 帖、收 60 个赞、注册满 30 天 |

- **只在会改变统计的动作之后重算**（发主题、发回复、被点赞），不在每个请求上算：等级是给别人看的身份，晚几秒生效没有后果，而每个页面多跑三条聚合有后果。
- **只升不降**：统计是活的，取消一个赞、隐藏一条楼层都会让算出来的值变小。既然它不是积分，就不该因为「今天没发」被扣回去。
- 到 3 级时同一条 update 把 `member` 升成 `veteran`；手工授予过的 veteran 不会因为统计回落被收回。

几个刻意设的边界：

- 不能改自己的角色 —— 手滑降级后没有另一个管理员能救你
- 不能把最后一个管理员降级 —— 站点必须始终有人能进后台
- 板块 slug 创建后不可改 —— 它已经出现在 URL 与外部链接里
- 删除账号只有管理员能做 —— 维护者能禁言，但不该能抹掉一个账号

### 后台权限：五扇门，可以单独开

后台不是一个整体。管理员组默认拥有全部五项，但组权限可以改，也可以把其中**一项**单独授予某个成员（单独授予或塞进一个非内置组）——不必先把他提成管理员，也就不会顺带给出禁言、隐藏楼层这些权力。

| 权限键 | 管什么 |
|--------|--------|
| `admin:users` | 成员列表（含状态筛选与最后活跃）、角色变更、禁言 / 解禁、重置密码、邀请码、头衔目录 |
| `admin:boards` | 板块的新建、修改与删除，以及板块版主名单 |
| `admin:tags` | 标签的改名与合并 |
| `admin:settings` | 站点设置 |
| `admin:privileges` | 后台权限的授予与收回、权限组的增删改与成员 |

路由到权限的映射写在 `apps/api/src/modules/admin/privileges.ts` 的 `privilegeForPath`，**未登记的路径一律 fail-closed**（要求 `admin:privileges`）。新增后台端点却忘了登记，结果是 403 而不是人人可进——错在关门，不在开门。

前端的页签与侧栏入口按 `capabilities` 里的 `admin:*` 键显隐；那只是菜单可见性，真正的判定在每个端点的 preHandler 里。

删除账号与审计清理**不在五扇门里**：`admin:users` 只给到禁言与解禁，删除仍只认 `role = admin`（`deleteAccount` 里那一条判断，不经过任何授予表）；`/api/admin/audit*` 不登记进 `privilegeForPath`，preHandler 的 fail-closed 兜底要求 `admin:privileges`。能让人闭嘴、能抹掉一个人、能烧掉日志，是三种性质的权力。

### 权限组：角色就是内置组

角色不再是一串写死在代码里的 `if`。「谁是成员」仍由 `users.role` 决定，但它指向的四个角色在库里就是四行**内置权限组**（`permission_groups.role` 绑定 member / veteran / moderator / admin），组上挂一张权限键清单。管理员可以改这张清单，也可以新建组、往里放人。

- **最终权限 = 主组 ∪ 附加组 ∪ 单独授予**。三路合并在 `listGrants`（`apps/api/src/modules/admin/privileges-repo.ts`）一处完成，所有判定都走 `hasGrant` —— 合并散在多个出口，就会出现「组权限在这个接口生效、在那个接口不生效」。
- **权限目录 16 键，分三档**：基础（`read` `write` `create_thread`）、站内（`moderate` `hide_post` `suspend_user` `view_hidden_poll` `entry.write` `manage_boards` `manage_roles`）、后台（`admin_access` `admin:users` `admin:boards` `admin:tags` `admin:settings` `admin:privileges`）。`view_hidden_poll` 是唯一一个「看得更多」而不是「做得更多」的键：投票设成「仅发帖人可见」时，有它才能看到票数。写入未知键是 422：写进去也不会生效，不如当场说清楚。
- **内置组不能删，slug 不能改**；管理员组必须保留 `admin:privileges` 与 `admin:users` —— 少了前者没人能再改回来，少了后者没人能进成员页，站点就锁死了。
- **改完立刻生效**：判定每次请求现算（组表只有几十行，读它比引入一层缓存失效逻辑便宜），所以「加进组就能用、移出组就不能用」不需要重登。
- `capabilities` 里出现任一 `admin:*` 键时自动带 `admin_access`：否则只被授了一项后台权限的人看不到后台入口。
- 治理台、后台、条目编辑三处的判定都改成了权限键，不再看角色：`moderate` 管治理台与板块维护、`entry.write` 管条目、`admin:*` 管对应的后台分区。删账号是唯一的例外，仍只认 `role = admin` —— 不可逆的动作不进入可授予的权限体系。

### 头衔：按活跃度自动解锁

头衔是**标签，不是权限**。它只影响显示，不改变任何判定，所以它按活跃度自动解锁，也可以由用户手选，但不能当奖励发放。

- 表 `titles`（`slug` / `name` / `description` / `min_posts` / `min_likes` / `min_days` / `priority` / `is_active`），`users.title_id` 指向它，`on delete set null`。三个门槛是**与**关系，0 表示不要求；`priority` 只决定自动挑哪一个，不参与解锁。
- **自动 = 已解锁里 priority 最高的那个**；用户可以在够得着的头衔里手选，`titleId: null` 回到自动。选一个没解锁的是 422，不是静默忽略。
- 刷新点与信任等级同一条路径（`refreshTrustLevel`）：发主题、发回复、被点赞之后各算一次。与等级不同，头衔**会回落** —— 标签的语义是「现在是什么」，调高门槛后够不着的人当场回到自动头衔。
- 展示位：主题列表的作者、楼层作者、主题详情的作者块、个人主页、`PATCH /api/users/me` 的响应。`GET /api/users/me/titles` 只返回已解锁的那些，避免用户点了才知道不行。
- 后台「头衔」页签可增删改（`admin:users` 门禁）。每次改动都会清掉 30 秒的进程内缓存，前台下一次请求就会用新门槛。种子五档：新人 / 常客 / 活跃成员 / 资深成员 / 元老。

### 站点设置：写一次，全站生效

站点地址、标题、描述、关键词、logo、favicon、页脚、注册方式、正文长度区间、单主题标签数上限、条目编辑所需的信任等级、访问限速——这些原先散落在常量里，现在集中在 `site_settings` 表。目录（`apps/api/src/modules/settings/catalog.ts`）是唯一来源：53 项设置分十组（站点信息 / 外观 / 注册 / 内容 / 访问限速 / 用户 / 积分 / 邮件 / 登录方式 / 维护），每项声明 `type`（`string` / `boolean` / `integer` / `enum` / `secret`）、取值范围、`description`、以及能不能对外（`public`）。`secret` 项加密落库，接口只回「已配置 / 未配置 / 无法解密」，明文不出进程。后台表单按目录渲染，新增一项设置只改目录，前端自动多出一行。

- 读取带 30 秒进程内缓存，任何一次写入都会立刻失效；并发冷读用同一个 in-flight promise 去重，不会出现十个请求同时查一遍库。
- 后台提交的是**差量**：只写改动过的键，未提交的键保持原值——两个人同时开着设置页，不会互相把对方刚改的那一项顶回默认值。
- 校验分两层：逐项按目录判定（整数查 `min` / `max`、字符串查长度与是否允许为空、`enum` 查是否在选项内、`format: "url"` 查是不是站内路径或 `http(s)://` 地址），再按「改完之后」的合并值检查跨字段约束（`minPostLength` 不得大于 `maxPostLength`）。任一项不合规，整次提交都不落库。未知键一律拒——写进库里永远不会被读到，只会让人以为生效了。
- 每次保存写一条 `audit_logs`（`action = settings.update`，`before` / `after` 是整份设置）。
- 公开出口 `GET /api/public/config` 只给目录里标了 `public` 的项：站点信息与外观（标题、描述、地址、关键词、logo、favicon、页脚）、注册方式、用户名与头像规则、积分开关、邮件通道开关，以及已配好的第三方登录 provider 名单。哪些项能出去由目录里的 `public` 标记决定，不另写一份名单；密钥类设置永远不会出现在这里。
- **页脚 HTML 在出口清洗，不是入口**：库里存原文，`getPublicConfig()` 用 `sanitize-html` 过一遍（标签白名单 `a/br/strong/em/p/span`，只放行 `http` / `https` / `mailto`，链接自动补 `rel="nofollow ugc noopener"`）。存清洗后的结果就再也改不了规则——想收紧时旧内容不会跟着变。
- 注册是**三态**（`open` / `invitation` / `closed`），不是布尔。两种挡回必须分开：关闭时「本站已关闭注册」，仅邀请时「本站目前仅限邀请注册」——都回「关闭了注册」会让被邀请的人以为这站不招人。登录页读同一份配置，注册被挡时直接不给表单。
- 访问限速的四项（开关、窗口毫秒、默认上限、登录用户倍数）在路由注册时读不到（那时还没有请求），所以限速钩子用 `getSettingsSnapshot()`：同步返回最近一次已知值，缓存过期时后台异步刷新，失败就按默认值继续——限速是保护，不该因为读设置失败把整站拒之门外。
- 用户名能不能改由 `user.handleChangeEnabled` 控制，**默认关闭**。用户名出现在历史楼层、@提及和外部链接里，改名会让旧引用指空；打开后个人设置页多出「用户名」字段，撞唯一索引回 409（「这个用户名已经被使用了」）。
- 旧版本把注册存成布尔 `registration.enabled`。升级后读到这个键就把它翻译成 `registration.mode`（仅当 mode 还是默认值 `open` 时），否则原本关闭注册的站点会在升级那一刻突然开放。
- 前端读同一份公开配置：侧栏品牌（有 `logoUrl` 用图，没有用首字母）、`document.title`、`link[rel=icon]`、页脚都跟着设置走；登录页在注册被挡时不渲染注册表单，话术与服务端的拒绝原因一致。

### 图片：只收三种位图，正文只认自己的地址

- 上传走 `POST /api/uploads`（要登录），`multipart/form-data`，上限 5 MB，只收 PNG / JPEG / WebP。**类型由文件头魔数判定**（`file-type` / `image-size`），不看扩展名也不看 `Content-Type`——那两项都是客户端自己说的。拒收 SVG（能带脚本，同源图片可以读 DOM）与 GIF（多帧会把一整页的节奏带跑）。
- 落盘路径是 `年/月/uuid.ext`，原始文件名只进数据库不参与路径。取图走 `GET /uploads/<key>`，公开、长缓存（`immutable`），`Content-Type` 由库里那一行决定。**先查库再读盘**：磁盘上的孤儿文件不该能被 URL 直接读到。key 来自 URL，所以拼绝对路径前做越界检查。
- 存储根目录由 `UPLOAD_DIR` 指定，缺省 `apps/api/var/uploads`；生产环境应指到一个挂载卷，否则重新部署就把用户上传的图丢了。
- 正文清洗的标签白名单放行 `img`，但只留 `src` 以 `/uploads/` 开头的那些：外链图与 `data:` 内联图在入库时就被去掉。外链图等于把访客的 IP 交给第三方，内联图则能把正文撑到几 MB（正文还要进检索与摘要）。
- 编辑器侧：设计系统给 `RichTextEditor` 加了 Image 扩展与插图按钮，新增 `onImageUpload` 属性由宿主提供上传实现——编辑器不认识上传接口，换存储不用改设计系统。

### 板块与标签：删空板块，合并同义标签

- 删板块走 `DELETE /api/admin/boards/:id`（要 `admin:boards`）。板块下还有主题时直接 422 并报出数量——**不做连带删除**：一次误点删掉几十条主题，没有任何回滚手段。板块表没有软删字段，删就是真删，所以「先清空」这道门必须由使用者自己走。
- 改板块仍不允许改 slug（`PATCH` 只收名称、简介、位置）：slug 已经出现在 URL 与外部链接里。
- 标签是用户自己打的词，需要的不是「删标签」而是「归一」。所以后台只给两件事：改名（`PATCH /api/admin/tags/:id`，唯一索引冲突翻成 409）与合并（`POST /api/admin/tags/:id/merge`，body 是 `{ targetId }`）。合并把来源标签上的主题全部移交目标，然后删掉来源；目标的 `usage_count` 用 `count(*)` 重算而不是两条相加——同时挂着两个标签的主题否则会被数两次。合并不可撤销，审计里记着来源与目标的完整快照，事后能查出「这个标签被谁并到哪去了」。
- 用户侧改标题 / 标签走 `PATCH /api/threads/:id`，作者本人与维护者都能改。标题会同时写进 `title_tokens`：只改 `threads.title` 的话，搜新标题搜不到、搜旧标题反而命中。维护者改别人的主题写审计（`thread.update`），作者改自己的不写——日常编辑进了审计，日志就只剩流水账。

### 板块版主：给一个板块，不给整个站点

维护者（`role = moderator`）是全站的：能锁任何板块的主题、隐藏任何楼层。但大多数站点真正想要的是「老王负责摄影版」——他的权力只在那个板块里。`board_moderators` 表就是这件事：一行 = 某人 + 某个板块。

- **这是加法表，不是减法表。** `role = moderator` 与 `admin` 照旧全站有效；只有本来不是维护者的人才需要这一行。反过来做（维护者必须有 scope 行否则无权）会让升级那一刻所有维护者同时失权，那是拿一次迁移换一次事故。
- 判定集中在一个函数：`apps/api/src/modules/moderation/scope.ts` 的 `canModerateBoard(user, boardId)`——admin 真、全站维护者真、其余查表。锁主题、改别人的标题、隐藏别人板块的楼层都走它。
- 举报队列、禁言、删账号**仍然只认全站维护者**：举报没有板块归属（一条楼层被举报时可能已经被移走），账号级动作更不该由某个板块的人决定。
- 详情页的 `canModerate` 由服务端按当前人与这个板块算出来，前端不再拿「角色是不是 moderator」自己推——角色推不出板块。
- 名单整体替换（`PUT /api/admin/boards/:id/moderators`，要 `admin:boards`），写一条 `board.moderators` 审计，`before` / `after` 存 handle 数组。名单本身不保留历史，历史在审计里。
- 候选人是全站成员搜索，不是「维护者名单」：板块版主常常要从普通成员里挑，用策展名单会让候选框看起来是空的。

### 邀请码：一次生成，按次数核销

站点设成「仅邀请」注册时，进来需要一张码。两张表：`invitation_codes`（`code` / `note` / `max_uses` / `used_count` / `expires_at` / `revoked_at`）与 `invitation_redemptions`（谁用哪张码进来的，主键 `(code_id, user_id)` 保证一人一张码只记一次）。

- 码是 16 位，字符集去掉了 `0` `O` `1` `l` `I`——手抄的时候这几个最容易看错。库里只存大写无分隔形态，用户输入时先去掉空格与连字符再转大写。
- `max_uses = 0` 表示不限次数；`expires_in_days` 留空表示永不过期。两者都由后台生成时填。
- 核销是**一条带条件的 update**：`set used_count = used_count + 1 where code = … and revoked_at is null and (expires_at is null or expires_at > now()) and (max_uses = 0 or used_count < max_uses) returning id`。先读后写会让两个人同时点注册把「还能用 1 次」用成 2 次。
- 建号失败会**把名额退回去**（`greatest(used_count - 1, 0)`），但只在用户行还没建出来时退——号已经建成就不能退，否则一次失败的网络往返就能白送一个名额。
- 四种不可用（不存在 / 已作废 / 已过期 / 用完）合成同一句「邀请码无效或已用完」。分开说等于告诉试码的人「这张确实存在，只是过期了」。
- 端点：`GET /api/admin/invitations`、`POST /api/admin/invitations`、`DELETE /api/admin/invitations/:id`（作废）。三条都挂在 `admin:users` 门下——邀请码决定「谁能进来」，和成员管理是同一件事，不另开第六扇门。作废一张已用过的码，不影响已经进来的人。

### 邮件：没有 SMTP，这条通道整条关掉

找回密码与邮箱验证都靠发信，而发信不是每个部署都有。所以这两项设置存的是**意愿**，读出来的是**生效值**：`getSettings()` 先用后台「设置 → 邮件」的三项（`mail.smtpUrl` / `mail.from` / `mail.log`，env 里对应的 `MAIL_URL` / `MAIL_FROM` / `MAIL_LOG` 仍在没配过时兜底）把配置推给发信模块，再把 `mail.passwordResetEnabled` / `mail.emailVerificationRequired` 与它的返回值相与。只有真的有一条 SMTP 通道（或非生产环境显式打开「邮件打到日志」）时才为真。

- 没配通道时：登录页不显示「忘记密码」，注册即视为邮箱已验证。反过来做（默认要求验证）等于一次部署把所有人关在门外。
- 发信失败只 `console.error` 不抛错：注册不该因为邮件服务器抽风变成 500。
- `MAIL_LOG` 只用于开发：把找回密码链接打进日志，等于把凭证交给所有能看日志的人；生产环境忽略它。没配 SMTP 且开着 `MAIL_LOG` 时，邮件落进程内 outbox，测试就从那里取令牌。
- 令牌是 32 字节随机值的 base64url，库里只存 sha256 —— 库被读走也换不回一条可用链接。有效期：重设密码 30 分钟，验证邮箱 24 小时。`consumeAuthToken` 用一条带条件的 update 落成「一次性」；重发会让同一用途的旧令牌立刻失效。
- `POST /api/auth/password/forgot` **恒回 202**，无论邮箱是否存在——回 404 就等于提供一个「这个邮箱在不在本站注册过」的查询接口。
- 改完密码（用令牌重设或自己改）会踢掉该账号全部会话：留着旧会话等于给偷到密码的人一条长期通道。
- 开启 `mail.emailVerificationRequired` 后，未验证邮箱的账号从 `capabilities` 里失去 `write` 与 `create_thread`，但**保留 `moderate` 与 `admin:*`**：把未验证的管理员锁在后台外，等于让站点失去救援手段。
- 三条匿名端点（`password/forgot`、`password/reset`、`email/verify`）在 CSRF 豁免名单里。不是「它们不重要」，而是 `/api/csrf-token` 要登录才发令牌：忘密码的人没有会话，点邮件链接的人可能在另一台设备上，不豁免就是永远 403。被 CSRF 触发的后果也只是「当事人收到一封自己没申请的邮件」——令牌只在那封信里。`/auth/email/resend` 要登录，按常规校验。
- 前端三页：`/forgot-password` 填邮箱、`/reset-password?token=` 设新密码、`/verify-email?token=` 打开即验证；三页都不套外壳（来的人多半正掉在外面）。个人设置页显示邮箱验证状态，未验证且开启要求时给「重新发送验证邮件」。

### 私信与屏蔽：只掐一条通道

- 没有「会话表」。会话列表是「按对方分组、取每组最后一条消息」的查询结果（`select distinct on (peer_id) ... order by peer_id, created_at desc`）：会话行只是最后一条消息的快照，多一张表就多一处必须同步的状态。
- 打开对话即全部标读（`markConversationRead`）；侧栏角标来自 `GET /api/messages/unread`，前端每分钟轮询一次。
- 发送成功返回 **201**：前端据此把消息追加进对话，而不是当成重发。
- 屏蔽双向生效：任一方屏蔽，双方都发不出去；两方向回的都是同一句「你们之间暂时无法发送私信」——说清谁屏蔽了谁，等于把屏蔽这件事告知被屏蔽者。历史消息仍然可读（响应带 `canSend: false`），公开帖子与楼层不受影响。
- 自己发给自己 422，给不存在或已注销的人 404；正文上限 2000 字符，表上就是 `varchar(2000)`。
- 前端：`/messages` 左会话右对话，`/messages/:handle` 直接打开某个人（从没说过话也能进，服务端回空列表 + 对方资料）；成员主页有「发私信」。

### 删除主题：软删，但所有出口都关掉

- `DELETE /api/threads/:id`，作者本人或**该板块**的维护者（全站 `moderator` / `admin` 也算，见上一节）。写的是 `threads.deleted_at`，不是物理删除：楼层、标签、订阅都留着，恢复时不用重建任何关联。
- 与 `status = archived` 是两件事：归档是「沉下去了但还找得到」，删除是「它不该继续存在」。归档仍在列表外、但详情可直接访问；删除连详情都 404。
- 过滤面写在一处又一处的查询条件里，所以每一处都要有：主题列表、详情、`findThreadForWrite`（删除后再回复直接 404）、检索、feed、板块统计、成员主页的主题列表。只在列表过滤等于给别的入口留路。
- 维护者删别人的主题会写审计 `thread.delete`（作者删自己不写：日常整理不该把日志变成流水账）。删掉的内容谁也读不到，事后要能回答是谁删的。

### 单层与条目：检索里的第二类结果

- `GET /api/posts/:id` 公开可读，返回楼层本身 + 所属主题的 `{id, title}`。隐藏的楼层、已删主题下的楼层都回 404：对读者它们都「不存在」，区分「有但被隐藏」反而泄露了治理动作。
- 全局检索的第一页会附带 `entries`（最多 5 条已发布条目），后续分页不带：条目是少量稳定文档，挂在顶上比混进楼层流里更容易被看到。
- 草稿条目不会被搜到 —— 搜索命中草稿等于把草稿箱敞开。条目的 `highlight` 与楼层用同一套摘要生成。

### 删除账号：两种模式，由数据决定

| 情况 | 行为 | 理由 |
|------|------|------|
| 从未留下痕迹（无主题/楼层/审计） | **物理删除** | 通常是误注册或测试号，留着只是噪音 |
| 有任何痕迹 | **软删除**（`status = deleted` + 腾出唯一键） | 审计表禁止 UPDATE/DELETE、外键是 restrict，物理删除会被数据库直接拒绝 |

调用方不能选模式，只能看返回的 `mode`（`hard` / `soft`）——不给开关，是因为开关会被误用，数据才是唯一可靠的依据。

「有痕迹」的判定**两个方向都算**：他做过什么（`actor_id`），以及别人对他做过什么（`target_type = user` 且 `target_id` 是他）。只查前者会让「被改过角色但从没操作过」的账号被当成无痕迹，删掉之后那条审计就失去了指向。

后台「成员与角色」把这几件事接在同一处：禁言 / 解禁走 `PUT /api/admin/users/:id/suspension`（要 `admin:users`），删除走 `DELETE /api/admin/users/:id`（仅管理员）。列表支持 `?status=active|suspended|deleted` 筛选，默认不含已注销账号——它们重名改成了 `gone_` 前缀，混在正常名单里只会让人误点。

「最后活跃」由每一次带会话的请求写入，**按用户节流到 5 分钟一次**：写库是请求路径上最贵的一步，而这一列的精度要求是几分钟，不是每一次点击。只统计登录的话，一个开着页面读了两小时的人会显示成早就走了。

后台这一行还有「重置密码」：`POST /api/admin/users/:id/password-reset`（要 `admin:users`）。它生成一串 20 位临时密码，旧密码立刻失效、该账号在全部设备上被登出，明文只在弹窗里出现一次——**不走邮件**：管理员重置是「这个号已经被接管了」的救援动作，该由操作者当面转交，也不该依赖站点 SMTP 此刻是否活着。明文**不写审计**：留一份可用密码等于把一次性凭证变成永久凭证。

## 登录设备与密码

`/settings` 的「登录设备」列出当前账号所有未过期会话（UA 原样回显、IP、登录时间），可以踢掉单条或「退出其它所有设备」。踢到当前这条时响应会清掉 cookie，前端跟着把本地登录态一起清——否则界面还显示着头像，下一次点击才发现 401。

**会话绝对过期，不滑动续期**：`expires_at` 在创建时算好（14 天，`SESSION_TTL_MS`），之后不再因为「有请求」往后推。滑动续期看着更友好，代价是一条被偷走的会话永远有效；绝对过期的代价只是「过一阵要重新登录一次」。

登录设备的 UA **不解析成设备名**：要正确识别设备类型得维护一份不断过期的特征库，识别错了比不识别更糟。原始 UA 加 IP 足够判断「这条是不是我」。

## 首次部署：管理员账户

库里**一个管理员都没有**时，首次启动会自动创建：

```
================================================================
  已创建初始管理员账户
================================================================
  用户名：admin
  密码：  <随机生成，仅本次打印>

  这串密码只显示这一次，请立刻保存到密码管理器。
  登录后请在「设置」里修改它。
================================================================
```

密码用 `crypto.randomInt` 生成（不是 `Math.random`，后者可预测），20 位，含大小写数字符号，并去掉了 `0/O`、`1/l/I` 这类容易抄错的字符。密码不出现在任何文件里。

已有管理员时不会重复创建，重启也不会打印。

## 环境变量与生产启动

所有变量在 `apps/api/src/env.ts` 里一次读完、一次用 zod 校验。缺关键值就直接启动失败——不会带着半残配置跑到某个请求上才炸。示例见 `apps/api/.env.example`。

| 变量 | 默认 | 说明 |
|------|------|------|
| `NODE_ENV` | `development` | `production` 下强制要求 `SESSION_SECRET` |
| `PORT` / `HOST` | `9179` / `0.0.0.0` | 监听地址 |
| `DATABASE_URL` | `postgres://tiez:tiez@127.0.0.1:5432/tiez` | 迁移、种子、运行时共用 |
| `WEB_ORIGIN` | `http://localhost:9178` | CORS 与 cookie 的 origin 判定 |
| `SESSION_SECRET` | 仅开发期有兜底 | 生产环境必须显式设置（≥16 字符） |
| `TRUST_PROXY` | `false` | 反代后设为 `true`，否则限流与审计拿到的是代理的 IP |
| `UPLOAD_DIR` | `apps/api/var/uploads` | 生产环境指到挂载卷，否则发版丢附件 |
| `SETTINGS_SECRET` | 回退 `SESSION_SECRET` | 后台敏感设置（SMTP 地址、OAuth client secret）的落库加密密钥，≥16 字符。**与 `SESSION_SECRET` 分开配**：轮换会话密钥时不会顺带让第三方凭据全部失效。换掉它 = 库里密文解不开，后台会显示「需要重新填写」 |
| `MAIL_URL` | 空 | SMTP 地址。已搬进后台「设置 → 邮件」，这里只在库里没有该值时兜底 |
| `MAIL_FROM` | `Tiez <no-reply@localhost>` | 发件人，同上走后台优先 |
| `MAIL_LOG` | `false` | 开发期把邮件打到日志与进程内队列；生产忽略。同上走后台优先 |
| `LOG_LEVEL` | `info` | `silent` 到 `trace` |
| `PUBLIC_API_URL` | `http://localhost:9179` | 后端自己的对外地址，第三方登录回调挂在它下面；开发期与 `WEB_ORIGIN` 不同源，所以分开配 |
| `OAUTH_GITHUB_CLIENT_ID` / `_SECRET` | 空 | GitHub OAuth App 凭据，后台「设置 → 登录方式」优先；两个都空则该按钮不出现，只配一个启动报错 |
| `OAUTH_OIDC_ISSUER` / `_CLIENT_ID` / `_SECRET` | 空 | 通用 OIDC，issuer 需能取到 `/.well-known/openid-configuration`；同样后台优先 |
| `OAUTH_OIDC_NAME` | `SSO` | 按钮上显示的名字，后台优先 |
| `WEBAUTHN_RP_ID` | `WEB_ORIGIN` 的主机名 | 通行密钥绑定的域名；换它等于换身份，已注册凭据全部失效。后台优先 |
| `WEBAUTHN_RP_NAME` | `Tiez` | 认证器弹窗里显示的站点名，后台优先 |
| `WEBAUTHN_ORIGIN` | `WEB_ORIGIN` | 浏览器打开的那个来源，须与页面实际地址一致；后台优先 |

`npm run dev:api` / `npm start` 会自动读 `apps/api/.env`（存在才读，缺了不报错）。

生产启动（**Node ≥ 22.18**，`engines` 已声明；更低的 22.x 没有默认开启的类型剥离，`--env-file-if-exists` 也要 22.9 起。CI 在 Node 24 上跑同一组命令）：

```bash
npm ci
npm run db:migrate --workspace @tiez/api
npm run build --workspace @tiez/web
NODE_ENV=production npm start --workspace @tiez/api
```

- 前端构建产物在 `apps/web/dist`。**存在时 API 会顺带托管它**（同源，cookie 与 CORS 都省事）：静态文件走 `@fastify/static`，未命中的 GET 深链接回 `index.html`，而 `/api` 与 `/uploads` 的 404 仍然是 JSON——把接口的「不存在」换成一张 HTML，客户端会以为请求成功然后 JSON 解析失败。没有 `dist` 就只跑 API，前端交给 Vite 或反向代理。
- 反代只需转发到 `127.0.0.1:9179`；记得把 `TRUST_PROXY=true` 打开，并确认代理会覆盖 `X-Forwarded-For`（代理是透传的话，客户端可以伪造 IP 绕过按 IP 的限流）。
- 上传目录必须是持久卷：容器重建会把进程目录换掉，图片留在里面等于每次发版丢一批附件。

### 开第三方登录与通行密钥

两者都在**后台「设置 → 登录方式」**里配，不用改代码、也不用碰 `.env`（env 只作为升级前的回退）。client secret 用 `SETTINGS_SECRET` 派生的密钥加密落库，接口只回「已配置 / 未配置 / 需要重填」，导出配置时也不会带出去。

**OAuth 的路由在启动时装配**（`@fastify/oauth2` 不支持 listen 后再挂路由），所以保存后页面会提示「需要重启后端才生效」——重启 API 即可，不用重新构建前端。每个 provider 的**回调地址就在那一项下面直接显示**，照着填进供应商后台，能省掉最常见的 `redirect_uri_mismatch`。

- **GitHub**：建一个 OAuth App，Homepage URL 填 `WEB_ORIGIN`，Authorization callback URL 填后台显示的那一条（默认 `http://localhost:9179/api/auth/oauth/github/callback`），把 client id / secret 填进「设置 → 登录方式」。
- **通用 OIDC**：填 issuer 与 client id / secret（issuer 需能取到 `/.well-known/openid-configuration`），回调地址同样以页面显示的为准。
- **通行密钥**：默认就能用（`localhost` 属于浏览器认可的安全上下文）。上真域名时确认 `WEB_ORIGIN` 是那个 https 域名，或在后台把 RP ID / Origin 显式填上，否则认证器会因为"域名对不上"直接拒绝。

配好后的自检：`curl -s localhost:9179/api/public/config | grep -o oauthProviders`，或直接看登录页——`oauthProviders` 非空时按钮才渲染。

配置本身可以整站搬走：后台「设置」顶部有「导出配置」，得到一个 JSON；在新机器上导入即可（密钥类不会随文件过去，导入后会明确告诉你有几项需要重填）。

## 治理与审计

处置动作（隐藏楼层、接受/驳回举报、禁言/解禁）各写一条 `audit_logs`，带 `before` / `after`。

举报入口在楼层菜单里（登录用户看不到自己写的那一层）：理由只能从「垃圾广告 / 辱骂攻击 / 离题内容 / 其它」四选一，具体说明写进补充说明。四条理由不做自由文本，是因为自由文本会出现「广告」「打广告」「发广告」三种写法，等到想统计「这类问题有多少」时一条都对不上。同一目标上的第二条未处理举报返回 409（「你已经举报过这个内容」），不是 500——重复点击是常态，不该看起来像服务器坏了。处置完会给举报人发一条通知，带着处置结论。

**`audit_logs` 只插入，永不更新或删除**——这条规则由数据库触发器 `audit_logs_no_update` / `audit_logs_no_delete` 强制，任何 update / delete 都会 `raise exception`：

```
ERROR:  audit_logs 只允许插入，不允许 UPDATE 操作
ERROR:  audit_logs 只允许插入，不允许 DELETE 操作
```

不是文档里的君子协定，是机器强制的：审计日志的价值全在「它记录的事真的发生过」，一旦可改就没有证明力。

### 清理过期审计：唯一允许删日志的地方

审计日志只增不减会撑爆表，但「可删」一旦松成常态就失去了证明力。所以只开一条极窄的口子：

- 保留天数 `audit.retentionDays` 在站点设置里（默认 180 天，30–3650），属于「维护」组；改了立刻对下一次清理生效。
- `GET /api/admin/audit` 给出总数、按当前保留天数算出的可清理条数、最早一条的时间——先看，再删。
- `POST /api/admin/audit/prune` 只认 `role = admin`，且**不登记进 `privilegeForPath`**，靠 preHandler 的 fail-closed 兜底。没给它单独一扇门，是因为「授予谁能烧日志」这件事本身没有安全的默认答案。
- 触发器从「DELETE 一律拒」改成「DELETE 仅当 `current_setting('tiez.audit_purge', true) = 'on'` 时放行」，而这条设置只在清理事务里用 `set local` 打开。`set local` 不是 `set`：连接池会把会话级变量带到下一个请求上，那等于给之后每一次删除都留了后门。
- 清理本身写一条 `audit.prune`（`before` 是保留天数与截止时间，`after` 是删了多少条）。「谁在什么时候清掉了哪一段」也是审计的一部分——否则最该被审的那个动作恰好不在日志里。

## 实时（SSE）

`GET /api/events` 是一条 `text/event-stream` 长连接，推送四类事件：

| event | 何时推 |
|-------|--------|
| `notification` | 有新通知，带未读总数 |
| `post` | 订阅的主题有新楼层 |
| `presence` | 在线名单变化 |
| `ping` | 每 25 秒心跳，防止中间设备掐断空闲连接 |

**用 SSE 不用 WebSocket**：只需要服务端到客户端的单向推送，`EventSource` 自带断线重连，服务端就是一个普通 HTTP 响应流。

前端在 `apps/web/src/features/realtime/provider.tsx`。**看门狗**：60 秒收不到任何事件（含心跳）就判定连接已死并重连——不能只依赖 `error` 事件，实测请求被中间层挡住时 `EventSource` 会一直停在 `open` 而不报错。SSE 断开期间未读数退回 20 秒轮询，恢复后重新停止轮询。

> **已知限制：单进程**。连接表在内存里，多实例部署时每个进程只知道自己那部分连接。要横向扩容必须换成 Postgres `LISTEN/NOTIFY` 或 Redis 广播。

## 对外接口

公开只读端点，**不需要登录**，按 IP 限流，带 `Cache-Control`：

| 端点 | 限额 |
|------|------|
| `GET /api/public/boards` | 60/分钟 |
| `GET /api/public/threads` | 60/分钟 |
| `GET /api/public/threads/:id` | 30/分钟 |
| `GET /api/public/stats` | 60/分钟 |
| `GET /api/public/config` | 60/分钟 |
| `GET /feed.atom`、`GET /b/:slug/feed.atom` | 30/分钟 |

- **只返回白名单字段**：不返回 email、passwordHash、role、trustLevel。
- **只返回 `state = visible` 的楼层**：被隐藏的楼层在公开出口里直接消失（内部接口保留空正文是为了不让楼层号留洞，对外连洞都不暴露）。
- `GET /uploads/*` 也是公开的（上传本身要登录），但不走上面的限流表：它返回的是静态文件、带一年 immutable 缓存，被反复请求正是缓存该做的事。
- Atom 用 [`feed`](https://www.npmjs.com/package/feed) 生成，**不手写 XML**：一个没转义的 `&` 就能让整份 feed 在别人的阅读器里解析失败。

### 嵌入代码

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

## 规格

`spec.md` 是论坛的实施规格：第一版范围、权限矩阵、数据模型、HTTP 接口、屏幕与设计系统组件的逐屏映射、组件缺口台账、里程碑验收。末尾第 12 节列出需要用户拍板的 8 项决策。

## 许可证

[MIT](LICENSE)。
