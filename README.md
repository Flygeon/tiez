# Tiez

Tiez 是一款可自托管的社区论坛，支持主题讨论、问答、投票和成员互动，并提供社区治理、积分成长与站点管理能力。

## 产品功能

- **内容与讨论**：板块、主题、楼层回复、标签、问答采纳、投票、图文内容编辑与图片上传。
- **发现与订阅**：中文全文检索、主题收藏、成员及板块/标签关注、RSS 订阅、社区动态和排行榜。
- **成员互动**：通知、浏览器推送、私信、在线状态和成员主页。
- **成长与积分**：信任等级、每日签到、每日及每周任务、成就、积分流水和积分商店。
- **社区治理**：举报处理、内容隐藏、账号限制、权限组、审计记录和管理后台。
- **账号安全**：邮箱验证、密码重置、GitHub 与 OIDC 登录、WebAuthn 通行密钥和登录设备管理。
- **站点管理**：注册方式、邮件与登录配置、板块与标签管理、站点导航、页脚、通知偏好和度量面板。

## 技术架构

| 部分 | 技术 |
| --- | --- |
| Web 应用 | Preact、preact-iso、TanStack Query for Preact |
| API 服务 | Fastify 5、Drizzle ORM、Node.js |
| 数据库 | PostgreSQL 16 |
| 设计系统 | `@flygeon/design-system` |
| 共享类型 | `@tiez/shared` |

仓库使用 npm workspaces 管理 Web 应用、API、设计系统、共享类型和设计预览应用。Web 界面使用仓库内的设计系统组件与语义化样式。

## 本地开发

### 环境要求

- Node.js 22.18 或更高版本
- npm 11.19.0
- Docker Compose

### 启动步骤

```bash
git clone https://github.com/Flygeon/tiez.git
cd tiez
npm ci
docker compose up -d
cp apps/api/.env.example apps/api/.env
npm run db:migrate
npm run dev
```

PowerShell 用户可使用 `Copy-Item apps/api/.env.example apps/api/.env` 复制环境文件。开发环境默认使用本机 PostgreSQL `127.0.0.1:5432`，API 监听 `9179`，Web 应用监听 `9178`。启动后访问 <http://localhost:9178>。

`docker-compose.yml` 中的数据库配置仅供本地开发。生产环境应配置独立凭据、HTTPS 和持久化上传目录。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 同时启动 API 与 Web 开发服务器 |
| `npm run dev:api` | 启动 API 开发服务器 |
| `npm run dev:web` | 启动 Web 开发服务器 |
| `npm run dev:preview` | 启动设计预览应用 |
| `npm run db:migrate` | 应用数据库迁移 |
| `npm run check` | 检查应用界面对设计系统规范的遵守情况 |
| `npm run typecheck` | 执行各 workspace 的 TypeScript 类型检查 |
| `npm test` | 运行自动化测试 |
| `npm run build` | 构建各 workspace 中定义了构建脚本的应用 |

## 配置

API 环境变量示例位于 [`apps/api/.env.example`](apps/api/.env.example)。本地启动前复制为 `apps/api/.env`，并按需修改数据库连接和站点来源。

生产环境至少需要配置：

- `DATABASE_URL`：PostgreSQL 连接地址
- `WEB_ORIGIN`：Web 应用的公开来源
- `PUBLIC_API_URL`：API 服务的公开地址
- `SESSION_SECRET`：会话签名密钥，至少 16 个字符
- `SETTINGS_SECRET`：加密存储管理后台敏感配置的密钥；未设置时使用 `SESSION_SECRET`

请将上传目录配置为持久化存储。SMTP、第三方登录和通行密钥可在管理后台设置；第三方登录回调地址须与身份提供方的配置保持一致。

## 许可证

[MIT](LICENSE)
