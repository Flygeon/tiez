import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import type { FastifyReply, FastifyRequest } from "fastify";
import { createHash } from "node:crypto";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import multipart from "@fastify/multipart";
import cors from "@fastify/cors";
import csrfProtection from "@fastify/csrf-protection";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { env } from "./env.ts";
import { ensureAdminAccount, printBootstrapResult } from "./lib/bootstrap.ts";
import { PING_INTERVAL_MS, closeAllConnections, heartbeat } from "./lib/sse.ts";
import { closeDb, pingDb } from "./db/client.ts";
import { AppError, ERROR_CODES } from "./lib/errors.ts";
import { adminRoutes } from "./modules/admin/routes.ts";
import { authRoutes } from "./modules/auth/routes.ts";
import { boardRoutes } from "./modules/board/routes.ts";
import { bookmarkRoutes } from "./modules/bookmark/routes.ts";
import { searchRoutes } from "./modules/search/routes.ts";
import { moderationRoutes } from "./modules/moderation/routes.ts";
import { messageRoutes } from "./modules/messages/routes.ts";
import { notifyRoutes } from "./modules/notify/routes.ts";
import { oauthRoutes } from "./modules/oauth/routes.ts";
import { webauthnRoutes } from "./modules/webauthn/routes.ts";
import { postRoutes } from "./modules/post/routes.ts";
import { pollRoutes } from "./modules/poll/routes.ts";
import { lotteryRoutes } from "./modules/lottery/routes.ts";
import { progressionRoutes } from "./modules/progression/routes.ts";
import { currencyRoutes } from "./modules/currency/routes.ts";
import { MAX_UPLOAD_BYTES } from "./modules/files/service.ts";
import { uploadRoutes } from "./modules/files/routes.ts";
import { metricsRoutes } from "./modules/metrics/routes.ts";
import { markdownRoutes } from "./modules/markdown/routes.ts";
import { feedRoutes } from "./modules/feed/routes.ts";
import { discoveryRoutes } from "./modules/public/discovery.ts";
import { publicRoutes } from "./modules/public/routes.ts";
import { realtimeRoutes } from "./modules/realtime/routes.ts";
import { registerCsrfHook } from "./modules/security/csrf-hook.ts";
import { getPublicConfig } from "./modules/settings/service.ts";
import { initHighlighter } from "./lib/content.ts";
import { createIndexRenderer } from "./lib/spa-html.ts";
import { csrfRoutes } from "./modules/security/routes.ts";
import { reactionRoutes } from "./modules/reaction/routes.ts";
import { threadRoutes } from "./modules/thread/routes.ts";
import { userRoutes } from "./modules/user/routes.ts";
import { followRoutes } from "./modules/follow/routes.ts";
import { pushRoutes } from "./modules/push/routes.ts";
import { communityRoutes } from "./modules/community/routes.ts";
import { type MetricsJob, startMetricsJob } from "./jobs/metrics-daily.ts";
import { type CleanupJob, startCleanupJob } from "./jobs/cleanup.ts";
import { db } from "./db/client.ts";
import { boards, posts, threads } from "./db/schema.ts";
import { and, eq, sql } from "drizzle-orm";

/** 仅 production 且 apps/web/dist 存在时由 API 一并托管前端，同源部署 */
const WEB_DIST = fileURLToPath(new URL("../../web/dist/", import.meta.url));
const spaRoot =
  env.NODE_ENV === "production" && existsSync(new URL("../../web/dist/index.html", import.meta.url))
    ? WEB_DIST
    : null;

const INDEX_HTML_PATH = fileURLToPath(new URL("../../web/dist/index.html", import.meta.url));

/** Vite 产物目录：文件名带内容哈希，改内容就换名，可以按 immutable 长缓存 */
const ASSETS_DIR = fileURLToPath(new URL("../../web/dist/assets/", import.meta.url));

/** 注册顺序：cookie 必须先于任何读 session 的插件，cors 必须先于路由 */
export async function buildServer() {
  await initHighlighter();
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      // 开发期直接打单行，比 JSON 好读；生产环境交给 pino 默认的 JSON。
      ...(env.NODE_ENV === "development"
        ? { transport: { target: "pino-pretty", options: { translateTime: "HH:MM:ss" } } }
        : {}),
    },

    /** 请求体上限 1 MB：sanitizeBody 的 6 万字限制发生在解析之后，拦不住大包 */
    bodyLimit: 1024 * 1024,

    /** 设 256 以容纳 120 字符的 slug，且 Fastify 5 起必须放在 routerOptions 里 */
    routerOptions: { maxParamLength: 256 },

    // 反代部署时打开 TRUST_PROXY，否则限流与审计里记的全是代理的地址。
    trustProxy: env.TRUST_PROXY,
  });

  /** CSP 的 frame-ancestors 必须是 *，否则 /embed/t/:id 无法被第三方 iframe 嵌入 */
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        // 允许被任意站点 iframe 嵌入：这是嵌入卡片功能的前提。
        frameAncestors: ["*"],
      },
    },
    /** 必须关掉 X-Frame-Options：与 CSP 并存时浏览器取更严格的那个，会拦掉 embed */
    xFrameOptions: false,
    crossOriginResourcePolicy: { policy: "same-site" },
  });

  await app.register(cookie, { secret: env.SESSION_SECRET });

  await app.register(csrfProtection, {
    // CSRF 令牌走 X-CSRF-Token 头而非表单字段，全站 JSON API 没有表单提交
    sessionPlugin: "@fastify/cookie",
    cookieOpts: { signed: true, sameSite: "lax", httpOnly: true, path: "/" },
  });

  await app.register(cors, {
    origin: env.WEB_ORIGIN,
    // 开发期前端 9178、后端 9179 跨源，不带 credentials 浏览器不会带 cookie
    credentials: true,
  });

  /** 限流全局关掉，只在无身份的公开接口按 IP 逐个开，避免共用出口 IP 误伤 */
  await app.register(rateLimit, {
    global: false,
  });

  /** multipart 上限写死在插件上，解析到上限即停，不会先把大文件读进内存 */
  await app.register(multipart, {
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  });

  /** 业务代码只抛 AppError，状态码与 { error: { code, message, fieldErrors? } } 形状在这里统一 */
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.status).send({
        error: {
          code: error.code,
          message: error.message,
          ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
        },
      });
    }

    // zod 的校验错误也走同一个形状，客户端只需要认一种。
    if (error instanceof Error && error.name === "ZodError") {
      // issues 映射成 fieldErrors，表单才能指出是哪个字段错了
      const issues = (error as Error & { issues?: Array<{ path?: Array<string | number | symbol>; message?: string }> }).issues ?? [];
      const fieldErrors = issues.flatMap((issue) => {
        const field = issue.path?.[0];
        if (typeof field !== "string" || !issue.message) return [];
        return [{ field, message: issue.message }];
      });

      /** 对象级 refine 的 issue 没有 path（空数组），只认 path[0] 会丢掉它那句更具体的提示 */
      const rootMessage = issues.find(
        (issue) => typeof issue.path?.[0] !== "string" && issue.message,
      )?.message;

      return reply.status(422).send({
        error: {
          code: ERROR_CODES.VALIDATION_FAILED,
          message: fieldErrors[0]?.message ?? rootMessage ?? "提交的内容不合法",
          ...(fieldErrors.length > 0 ? { fieldErrors } : {}),
        },
      });
    }

    /** 插件错误自带 statusCode 而不是 AppError，须按 4xx/5xx 分流，否则全部变成 500 */
    const rawStatus = (error as { statusCode?: unknown }).statusCode;
    const statusCode = typeof rawStatus === "number" ? rawStatus : 500;

    if (statusCode === 429) {
      return reply.status(429).send({
        error: { code: ERROR_CODES.RATE_LIMITED, message: "请求太频繁，请稍后再试" },
      });
    }

    if (statusCode >= 400 && statusCode < 500) {
      // 4xx：把插件消息透出去，但换成项目统一的 { error: { code, message } } 形状。
      const isCsrf = statusCode === 403;
      return reply.status(statusCode).send({
        error: {
          code: isCsrf ? ERROR_CODES.FORBIDDEN : ERROR_CODES.VALIDATION_FAILED,
          message: isCsrf
            ? "请求校验失败，请刷新页面后重试"
            : ((error as Error).message ?? "请求不合法"),
        },
      });
    }

    request.log.error({ err: error }, "未处理的错误");
    return reply.status(500).send({
      error: { code: ERROR_CODES.INTERNAL, message: "服务器出错了" },
    });
  });

  /** 首屏 HTML 现拼：dist 里写死的是 Tiez，直接回原文会让刷新先闪一下旧名再变成站点名 */
  const renderIndex = createIndexRenderer(INDEX_HTML_PATH);
  const sendIndex = async (request: FastifyRequest, reply: FastifyReply) => {
    const publicConfig = await getPublicConfig();
    const { siteTitle, siteDescription } = publicConfig;
    const path = request.url.split("?")[0] ?? "/";
    let pageTitle: string | undefined;
    let description: string | undefined = siteDescription || undefined;

    try {
      const threadMatch = /^\/t\/([0-9a-f-]{36})$/i.exec(path);
      if (threadMatch?.[1]) {
        const rows = await db
          .select({ title: threads.title, bodyText: posts.bodyText })
          .from(threads)
          .leftJoin(posts, and(eq(posts.threadId, threads.id), eq(posts.floor, 1), eq(posts.state, "visible")))
          .where(and(eq(threads.id, threadMatch[1]), sql`${threads.deletedAt} is null`))
          .limit(1);
        if (rows[0]) {
          pageTitle = rows[0].title;
          if (rows[0].bodyText) description = rows[0].bodyText.slice(0, 160);
        }
      } else {
        const boardMatch = /^\/b\/([^/]+)$/.exec(path);
        if (boardMatch?.[1]) {
          const rows = await db
            .select({ name: boards.name, summary: boards.summary })
            .from(boards)
            .where(sql`lower(${boards.slug}) = lower(${decodeURIComponent(boardMatch[1])})`)
            .limit(1);
          if (rows[0]) {
            pageTitle = rows[0].name;
            if (rows[0].summary) description = rows[0].summary;
          }
        }
      }
    } catch {
      // SEO 预填失败时回退到站点默认标题，不影响页面正常打开
    }

    const html = renderIndex({
      siteTitle,
      pageTitle,
      description,
      logoUrl: publicConfig.logoUrl,
      faviconUrl: publicConfig.faviconUrl,
      boot: publicConfig,
    });
    // 正文哈希当 ETag：HTML 是 no-cache（标题随站点设置变），但内容没变时回 304 比回整份便宜。
    const etag = `"${createHash("sha1").update(html).digest("base64url").slice(0, 20)}"`;
    reply.header("cache-control", "no-cache").header("etag", etag);
    if (request.headers["if-none-match"] === etag) return reply.status(304).send();
    return reply.type("text/html; charset=utf-8").send(html);
  };

  /** SPA 深链接回拼好的 index.html，但 /api 与 /uploads 的 404 必须保持 JSON */
  app.setNotFoundHandler(async (request, reply) => {
    const pathname = request.url.split("?")[0] ?? "";
    const isPage =
      spaRoot !== null &&
      (request.method === "GET" || request.method === "HEAD") &&
      !pathname.startsWith("/api") &&
      !pathname.startsWith("/uploads");
    if (isPage) return sendIndex(request, reply);

    return reply.status(404).send({
      error: { code: ERROR_CODES.NOT_FOUND, message: "接口不存在" },
    });
  });

  // CSRF 钩子必须在路由注册之前挂好，否则先注册的路由不受它保护。
  registerCsrfHook(app);

  await app.register(csrfRoutes);
  await app.register(authRoutes);
  // 第三方登录与通行密钥在认证后注册，它们的回调与断言接口同样要能读到会话
  await app.register(oauthRoutes);
  await app.register(webauthnRoutes);
  await app.register(boardRoutes);
  await app.register(bookmarkRoutes);
  await app.register(searchRoutes);
  await app.register(threadRoutes);
  // 放在 threadRoutes 之后只为保持「先业务模块、后账号资料」的阅读顺序，前缀并不重叠
  await app.register(userRoutes);
  await app.register(followRoutes);
  await app.register(pushRoutes);
  await app.register(communityRoutes);
  // 与 threads 同前缀但方法不同，Fastify 按「方法 + 路径」匹配，不会冲突
  await app.register(postRoutes);
  // 编辑器预览与发帖共用同一套渲染与清洗，单独一个前缀免得混进业务接口
  await app.register(markdownRoutes);
  await app.register(pollRoutes);
  await app.register(lotteryRoutes);
  await app.register(progressionRoutes);
  await app.register(currencyRoutes);
  await app.register(reactionRoutes);
  await app.register(notifyRoutes);
  await app.register(messageRoutes);
  await app.register(moderationRoutes);
  /** 实时事件流只注册路由，SSE 连接在请求进来时才建立，注册顺序无关 */
  await app.register(realtimeRoutes);
  await app.register(publicRoutes);
  await app.register(discoveryRoutes);
  await app.register(feedRoutes);
  await app.register(metricsRoutes);
  await app.register(uploadRoutes);
  await app.register(adminRoutes);

  /** wildcard 必须为 true：false 会在注册时用 glob 快照目录，之后新增的哈希资源永远不服务 */
  if (spaRoot !== null) {
    await app.register(fastifyStatic, {
      root: spaRoot,
      prefix: "/",
      wildcard: true,
      /**
       * 产物旁边的同名 .br 由 `npm run build` 生成（scripts/precompress-web-dist.mjs），
       * 打开后插件按 Accept-Encoding 直接吐 .br 并自己补 Vary，运行时不做压缩。
       * nginx 没编 brotli 模块，所以这一步只能在 Node 侧解决。
       */
      preCompressed: true,
      /**
       * 不设就是 `public, max-age=0`，浏览器每次访问都要回源验证一遍哈希资源。
       * assets 下的文件名带内容哈希，内容一变名字就变，所以可以一年免验证；
       * html 反过来必须每次回源，否则部署后用户拿到旧壳子。
       */
      setHeaders(reply, filePath) {
        reply.header(
          "cache-control",
          filePath.startsWith(ASSETS_DIR)
            ? "public, max-age=31536000, immutable"
            : "no-cache",
        );
      },
    });

    /** 根路径同样要现拼，交给静态插件会返回写死了 Tiez 的原文 */
    app.get("/", async (request, reply) => sendIndex(request, reply));
  }

  /** SSE 心跳 25 秒一次，定时器须在 onClose 清理，否则 app.close() 后进程不退出 */
  const pingTimer = setInterval(() => heartbeat(), PING_INTERVAL_MS);

  /** 关停须先 clearInterval 再 closeAllConnections，否则 app.close() 会一直等永不结束的 SSE 响应 */
  app.addHook("onClose", async () => {
    clearInterval(pingTimer);
    closeAllConnections();
  });


  /** 健康检查要能区分进程活着与数据库连得上，数据库挂了回 503 而不是 200 */
  app.get("/api/health", async (_request, reply) => {
    const dbOk = await pingDb();
    return reply.status(dbOk ? 200 : 503).send({
      status: dbOk ? "ok" : "degraded",
      database: dbOk ? "up" : "down",
    });
  });

  return app;
}

async function main() {
  /** 建管理员须在 listen 之前完成，失败即退出，不让没有管理员的站点对外服务 */
  try {
    const bootstrap = await ensureAdminAccount();
    printBootstrapResult(bootstrap);
  } catch (error) {
    console.error("✗ 初始化管理员账户失败：", error);
    process.exit(1);
  }

  const app = await buildServer();

  /** 每日指标任务只在 main 里启动，buildServer 被测试 import 时绝不能挂定时器 */
  let metricsJob: MetricsJob | null = null;
  let cleanupJob: CleanupJob | null = null;

  const shutdown = async (signal: string) => {
    app.log.info(`收到 ${signal}，正在关闭`);
    /** 关停顺序：停定时任务 → 掐 SSE → 关 Fastify → 关连接池，否则卡在 graceful termination */
    metricsJob?.stop();
    cleanupJob?.stop();
    closeAllConnections();
    await app.close();
    await closeDb();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  try {
    await app.listen({ port: env.PORT, host: env.HOST });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }

  if (env.METRICS_JOB) {
    metricsJob = startMetricsJob();
    app.log.info(`每日指标任务已启动，下次运行：${metricsJob.nextRun?.toISOString() ?? "无"}`);
  }
  cleanupJob = startCleanupJob();
  app.log.info(`每日清理任务已启动，下次运行：${cleanupJob.nextRun?.toISOString() ?? "无"}`);
}

// 只有直接运行时才启动，被测试 import 时不自动 listen。
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  void main();
}
