import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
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
import { searchRoutes } from "./modules/search/routes.ts";
import { moderationRoutes } from "./modules/moderation/routes.ts";
import { messageRoutes } from "./modules/messages/routes.ts";
import { notifyRoutes } from "./modules/notify/routes.ts";
import { oauthRoutes } from "./modules/oauth/routes.ts";
import { webauthnRoutes } from "./modules/webauthn/routes.ts";
import { postRoutes } from "./modules/post/routes.ts";
import { pollRoutes } from "./modules/poll/routes.ts";
import { currencyRoutes } from "./modules/currency/routes.ts";
import { entryRoutes } from "./modules/entry/routes.ts";
import { MAX_UPLOAD_BYTES } from "./modules/files/service.ts";
import { uploadRoutes } from "./modules/files/routes.ts";
import { metricsRoutes } from "./modules/metrics/routes.ts";
import { feedRoutes } from "./modules/feed/routes.ts";
import { publicRoutes } from "./modules/public/routes.ts";
import { realtimeRoutes } from "./modules/realtime/routes.ts";
import { registerCsrfHook } from "./modules/security/csrf-hook.ts";
import { csrfRoutes } from "./modules/security/routes.ts";
import { reactionRoutes } from "./modules/reaction/routes.ts";
import { threadRoutes } from "./modules/thread/routes.ts";
import { userRoutes } from "./modules/user/routes.ts";

/**
 * 生产环境要不要顺便把前端也发出去。
 *
 * 构建产物在 apps/web/dist。没有它就只跑 API（开发期前端由 Vite 自己发，
 * 两进程各管各的）；有它就让 API 一起托管，省掉「前端要另外找个静态服务器」
 * 这一步 —— 同源部署也顺带解决了 cookie 与 CORS。
 *
 * 只在 production 下生效：测试环境里 dist 可能是上一次构建的旧文件，
 * 让它参与路由会让「这个 404 是谁回的」变得看运气。
 */
const WEB_DIST = fileURLToPath(new URL("../../web/dist/", import.meta.url));
const spaRoot =
  env.NODE_ENV === "production" && existsSync(new URL("../../web/dist/index.html", import.meta.url))
    ? WEB_DIST
    : null;

/**
 * 服务端的组装顺序是有讲究的：
 * cookie 必须在任何读 session 的插件之前注册，否则 request.cookies 是 undefined；
 * cors 必须在路由之前，否则预检请求会落到 404。
 */
export async function buildServer() {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      // 开发期直接打单行，比 JSON 好读；生产环境交给 pino 默认的 JSON。
      ...(env.NODE_ENV === "development"
        ? { transport: { target: "pino-pretty", options: { translateTime: "HH:MM:ss" } } }
        : {}),
    },

    /**
     * 请求体上限 1 MB。
     *
     * 不设的话任何人都能发一个 500 MB 的 JSON 把进程撑爆 —— 而
     * sanitizeBody 里那个「正文最多 6 万字」的限制发生在**解析之后**，
     * 那时内存已经被占用了。
     *
     * 1 MB 足够容纳任何合法请求：最长的一篇条目正文是 12 万字，
     * UTF-8 中文三字节 + HTML 标签，约 500 KB 封顶。
     */
    bodyLimit: 1024 * 1024,

    /**
     * 参数长度上限。默认 100 字符，但我们的 slug 上限是 120 ——
     * 不调的话 /w/一个很长的slug 会得到 404 而不是 422，
     * 排查时会误以为是路由问题。
     *
     * 放在 routerOptions 里：Fastify 5 起顶层的 maxParamLength 已废弃，
     * 访问会打一条 FSTDEP022 警告。
     */
    routerOptions: { maxParamLength: 256 },

    // 反代部署时打开 TRUST_PROXY，否则限流与审计里记的全是代理的地址。
    trustProxy: env.TRUST_PROXY,
  });

  /**
   * 安全响应头。
   *
   * 注意 CSP 的 frame-ancestors 放开成 *：/embed/t/:id 的存在意义就是被第三方
   * iframe 嵌入，默认的 'self' 会让那个功能直接失效。
   * 其它指令保持收紧 —— 我们不允许页面里跑内联脚本或外部脚本。
   */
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
    /**
     * X-Frame-Options 必须与 CSP 的 frame-ancestors 一致。
     *
     * helmet 默认发 X-Frame-Options: SAMEORIGIN，而浏览器在两者同时存在时
     * **取更严格的那个** —— 于是 CSP 里放开的 frame-ancestors * 白写了，
     * /embed/t/:id 会被 XFO 拦掉。这里关掉 XFO，只留 CSP 一条规则，
     * 避免两套策略互相打架。
     */
    xFrameOptions: false,
    crossOriginResourcePolicy: { policy: "same-site" },
  });

  await app.register(cookie, { secret: env.SESSION_SECRET });

  await app.register(csrfProtection, {
    // 令牌通过 X-CSRF-Token 头传，而不是表单字段。
    // 我们全站 JSON API，没有表单提交。
    sessionPlugin: "@fastify/cookie",
    cookieOpts: { signed: true, sameSite: "lax", httpOnly: true, path: "/" },
  });

  await app.register(cors, {
    origin: env.WEB_ORIGIN,
    // 前后端同源部署时这条不起作用，但开发期 9178 → 9179 是跨源的，
    // 不带 credentials 的话 cookie 根本不会被浏览器带上。
    credentials: true,
  });

  /**
   * 限流。全局关掉，只在需要的地方逐个开。
   *
   * 为什么不是全局开着：登录、发帖这些接口本来就有自己的权限与频率约束，
   * 再加一层按 IP 的粗限流会在多人共用一个出口 IP 的场景（学校、公司）
   * 误伤正常用户。而公开接口没有身份，按 IP 限流是唯一可用的门槛。
   */
  await app.register(rateLimit, {
    global: false,
  });

  /**
   * multipart 只为 POST /api/uploads 存在。
   *
   * 上限写死在插件上（而不是只在业务代码里判断）：插件在解析到上限时就停下，
   * 不会先把 200 MB 读进内存再告诉我们「太大了」。
   */
  await app.register(multipart, {
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  });

  /**
   * 错误处理集中在这里：业务代码只管抛 AppError，
   * 由这里决定状态码与响应形状。响应体永远长这样：
   *   { error: { code, message, fieldErrors? } }
   */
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
      // 把 issues 映射成 fieldErrors：表单要能指出是哪个字段错了。
      // 只回一句「提交的内容不合法」等于让用户自己猜八个输入框里哪个有问题。
      const issues = (error as Error & { issues?: Array<{ path?: Array<string | number | symbol>; message?: string }> }).issues ?? [];
      const fieldErrors = issues.flatMap((issue) => {
        const field = issue.path?.[0];
        if (typeof field !== "string" || !issue.message) return [];
        return [{ field, message: issue.message }];
      });

      /**
       * 对象级 refine 的 issue 没有字段路径（`path` 是空数组）。
       *
       * 「没有要修改的内容」这种话是针对整个请求体的，指定不到某个输入框，
       * 但它是一句有用的提示；只认 path[0] 的话它会被丢掉，用户看到的是兜底的
       * 「提交的内容不合法」，比原话更没用。
       */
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

    /**
     * 插件抛的错误自带 statusCode，但它们不是 AppError。
     *
     * 不认 statusCode 的话，一切插件错误都会变成 500「服务器出错了」——
     * 那是在骗人：服务端完全正常。而且后果是具体的：
     *   - 限流超限显示 500 → 客户端会重试 → 限流彻底失效
     *   - CSRF 令牌缺失显示 500 → 用户以为服务挂了，不会想到刷新页面
     *
     * 按 4xx/5xx 分流：4xx 是调用方的问题，原样透出（换成统一错误形状）；
     * 5xx 说明服务端真出事了，不把内部细节泄漏给客户端。
     */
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

  /**
   * 前端是单页应用，刷新 /t/:id 这类深链接时服务端必须回 index.html ——
   * 回 404 的话用户收藏的每一条链接都会在下一次刷新时失效。
   * 但 /api 与 /uploads 的 404 必须保持 404：把接口的「不存在」
   * 换成一张 HTML 页面，客户端会以为请求成功、然后 JSON 解析失败。
   */
  app.setNotFoundHandler((request, reply) => {
    const pathname = request.url.split("?")[0] ?? "";
    const isPage =
      spaRoot !== null &&
      (request.method === "GET" || request.method === "HEAD") &&
      !pathname.startsWith("/api") &&
      !pathname.startsWith("/uploads");
    if (isPage) return reply.sendFile("index.html");

    return reply.status(404).send({
      error: { code: ERROR_CODES.NOT_FOUND, message: "接口不存在" },
    });
  });

  // CSRF 钩子必须在路由注册之前挂好，否则先注册的路由不受它保护。
  registerCsrfHook(app);

  await app.register(csrfRoutes);
  await app.register(authRoutes);
  // 第三方登录与通行密钥都挂在认证之后注册：它们的回调/断言接口同样要能读
  // 到会话与 cookie，而 @fastify/cookie 必须在任何读 session 的插件之前。
  await app.register(oauthRoutes);
  await app.register(webauthnRoutes);
  await app.register(boardRoutes);
  await app.register(searchRoutes);
  await app.register(threadRoutes);
  // 放在 threadRoutes 之后：/api/users/* 与 /api/threads/* 前缀不重叠，
  // 但保持「先业务模块、后账号资料」的阅读顺序。
  await app.register(userRoutes);
  // 发帖/回复挂在 threads 之后：两条路由都以 /api/threads 开头，
  // 但 HTTP 方法不同（GET vs POST），Fastify 的路由树按「方法 + 路径」匹配，不会冲突。
  await app.register(postRoutes);
  await app.register(pollRoutes);
  await app.register(currencyRoutes);
  await app.register(reactionRoutes);
  await app.register(notifyRoutes);
  await app.register(messageRoutes);
  await app.register(moderationRoutes);
  /**
   * 实时事件流。
   *
   * 注册顺序无所谓（路径与其它接口不重叠），但它必须早于健康检查之后的所有
   * 长时间运行的逻辑 —— 这里只是注册路由，真正的连接在请求进来时才建立。
   */
  await app.register(realtimeRoutes);
  await app.register(publicRoutes);
  await app.register(feedRoutes);
  await app.register(entryRoutes);
  await app.register(metricsRoutes);
  await app.register(uploadRoutes);
  await app.register(adminRoutes);

  /**
   * 静态资源。wildcard: false 表示「只按真实文件匹配」，不接管整个 GET 空间，
   * 这样未命中的路径会落到上面的 notFoundHandler，由它决定回页面还是回 404。
   */
  if (spaRoot !== null) {
    await app.register(fastifyStatic, {
      root: spaRoot,
      prefix: "/",
      wildcard: false,
    });
  }

  /**
   * SSE 心跳。25 秒一次，防止中间设备把空闲连接掐断。
   *
   * 定时器挂在 app 上并在 onClose 时清理：不清理的话每次 app.close()
   * 之后定时器还在跑，测试里会看到「进程不退出」。
   */
  const pingTimer = setInterval(() => heartbeat(), PING_INTERVAL_MS);

  /**
   * 关停时必须先掐掉所有 SSE 长连接。
   *
   * 不掐的话 app.close() 会一直等这些「永不结束」的响应，进程卡在
   * graceful termination，重启就变成了「端口释放了但进程不退出」。
   * 顺序很重要：先 clearInterval（不再发心跳），再 closeAllConnections
   * （主动 end 每条流），最后才让 Fastify 收尾。
   */
  app.addHook("onClose", async () => {
    clearInterval(pingTimer);
    closeAllConnections();
  });


  /**
   * 健康检查要能区分「进程活着」与「数据库连得上」。
   * 只返回 200 不看数据库的话，数据库挂了负载均衡照样打进来。
   */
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
  /**
   * 初始化管理员账户。
   *
   * 放在 listen 之前：如果这一步失败（数据库连不上），
   * 我们不该让一个「没有任何管理员」的站点对外服务。
   *
   * 只在这个进程是真正要服务请求时才做 —— buildServer 被测试 import 时不算。
   */
  try {
    const bootstrap = await ensureAdminAccount();
    printBootstrapResult(bootstrap);
  } catch (error) {
    console.error("✗ 初始化管理员账户失败：", error);
    process.exit(1);
  }

  const app = await buildServer();

  const shutdown = async (signal: string) => {
    app.log.info(`收到 ${signal}，正在关闭`);
    /**
     * 顺序：先掐 SSE，再关 Fastify。
     *
     * app.close() 会等待所有在途响应结束，而 SSE 是一条永不结束的响应 ——
     * 不先掐掉它，进程会一直挂在 graceful termination（端口释放了但进程不退出）。
     * onClose 钩子里也做了一次，但那发生在 close 已经开始等待之后，来不及。
     */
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
}

// 只有直接运行时才启动，被测试 import 时不自动 listen。
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  void main();
}
