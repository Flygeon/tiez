import type { FastifyInstance, FastifyRequest } from "fastify";
import { validationFailed } from "../../lib/errors.ts";

/**
 * CSRF 校验的挂载点。
 *
 * 为什么不给每个路由单独挂 onRequest: fastify.csrfProtection：
 * 那要改十几处，而「漏掉一处」的后果是那个端点没有防护且没人看得出来。
 * 这里用一个 preValidation 钩子按「方法 + 前缀」集中判定。
 */

/** 需要校验 CSRF 的方法。GET/HEAD/OPTIONS 是安全方法，不校验。 */
const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * 豁免的路径。
 *
 * 登录与注册：用户此时还没有会话，没有可被劫持的东西。
 * 登出：即使被 CSRF 触发，后果也只是「用户被登出」；
 * 要求它带令牌会让「令牌过期后无法登出」变成死结。
 *
 * 忘记密码、重设密码、验证邮箱：这三条只对「还没登录的人」有意义 ——
 * 忘密码的人会话早就没了，点邮件里的验证链接的人可能在另一台设备上。
 * 而 /api/csrf-token 要求登录才发令牌，所以不豁免等于把它们锁死成永远 403。
 * 被 CSRF 触发的后果也只是「受害者收到一封自己没申请的邮件」：
 * 令牌只出现在那封邮件里，攻击者拿不到，也改不了任何东西。
 *
 * 注意 /api/auth/email/resend 不在此列 —— 它要求登录，按常规校验。
 *
 * 后来补进同一条理由的两组：
 * - 改邮箱的确认：点邮件链接的人可能在另一台设备上、可能没登录。
 * - 通行密钥的登录两步：无用户名登录时浏览器里还没有身份，令牌根本发不出来；
 *   它的防重放靠服务端挑战（一次性、5 分钟过期），不依赖 CSRF 令牌。
 *   注意注册与管理的几条（/passkey/register/*、/passkeys）**不豁免** ——
 *   它们都要求登录，按常规校验。
 */
const EXEMPT = new Set([
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/logout",
  "/api/auth/password/forgot",
  "/api/auth/password/reset",
  "/api/auth/email/verify",
  "/api/auth/email/change/confirm",
  "/api/auth/passkey/login/options",
  "/api/auth/passkey/login/verify",
]);

export function registerCsrfHook(app: FastifyInstance): void {
  app.addHook("preValidation", async (request: FastifyRequest, reply) => {
    if (!UNSAFE_METHODS.has(request.method)) return;

    const path = request.url.split("?")[0] ?? "";
    if (!path.startsWith("/api/")) return;
    if (EXEMPT.has(path)) return;

    /**
     * 插件的校验函数签名是 (req, reply, done)，用 Promise 包一层。
     * 它校验 X-CSRF-Token 头（或 body._csrf），失败时自己 reply 403。
     */
    await new Promise<void>((resolve, reject) => {
      app.csrfProtection(request, reply, (error?: Error) => {
        if (error) reject(error);
        else resolve();
      });
    }).catch(() => {
      // 插件的 403 已经发出去了；这里把异常转成统一的错误形状，
      // 顺手让前端能识别出「该刷新了」而不是「服务器坏了」。
      throw validationFailed("请求校验失败，请刷新页面后重试");
    });
  });
}