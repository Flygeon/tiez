import type { FastifyInstance, FastifyRequest } from "fastify";
import { validationFailed } from "../../lib/errors.ts";

/** 用一个 preValidation 钩子按方法与前缀集中判定 CSRF，避免逐路由挂漏掉一处 */

/** 需要校验 CSRF 的方法。GET/HEAD/OPTIONS 是安全方法，不校验。 */
const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** 登录、注册、登出、找回密码与通行密钥登录豁免 CSRF，调用时多半还没有会话 */
/** 浏览上报匿名可写且按访客去重，不豁免游客会被 403 挡掉 */
const EXEMPT_PATTERNS: RegExp[] = [
  /^\/api\/threads\/[0-9a-f-]{36}\/view$/i,
  /** 外部兑换站服务端调用，没有浏览器会话；它自带 X-Redeem-Key 密钥校验 */
  /^\/api\/redeem$/i,
];

const EXEMPT = new Set([
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/logout",
  "/api/auth/password/forgot",
  "/api/auth/password/reset",
  "/api/auth/passkey/login/options",
  "/api/auth/passkey/login/verify",
]);

export function registerCsrfHook(app: FastifyInstance): void {
  app.addHook("preValidation", async (request: FastifyRequest, reply) => {
    if (!UNSAFE_METHODS.has(request.method)) return;

    const path = request.url.split("?")[0] ?? "";
    if (!path.startsWith("/api/")) return;
    if (EXEMPT.has(path)) return;
    if (EXEMPT_PATTERNS.some((pattern) => pattern.test(path))) return;

    /** 插件校验函数是 (req, reply, done) 签名，用 Promise 包一层 */
    await new Promise<void>((resolve, reject) => {
      app.csrfProtection(request, reply, (error?: Error) => {
        if (error) reject(error);
        else resolve();
      });
    }).catch(() => {
      // 插件的 403 已发出，这里转成统一错误形状让前端识别为「该刷新了」
      throw validationFailed("请求校验失败，请刷新页面后重试");
    });
  });
}