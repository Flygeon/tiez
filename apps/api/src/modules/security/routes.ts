import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth/routes.ts";

/**
 * CSRF 令牌发放。
 *
 * 为什么要它：认证靠 httpOnly cookie，而 cookie 会被浏览器**自动**带上 ——
 * 这正是 CSRF 的前提。SameSite=Lax 挡住了跨站的 POST，但它挡不住：
 *   - 同站 XSS（脚本发起的请求会带 cookie，且同源）
 *   - 某些旧浏览器 / 反代改写导致的 SameSite 失效
 * 双保险的代价很小：前端启动时取一次令牌，写请求带上它。
 *
 * 令牌放在响应体而不是 cookie：cookie 会自动发送，就不构成「只有我这一页
 * 能拿到」的证明。前端把它存进内存，随写请求放进 X-CSRF-Token 头。
 */

export async function csrfRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/csrf-token", async (request, reply) => {
    // 要求登录：未登录的人没有可被劫持的会话，发令牌没有意义。
    await requireUser(request);
    const token = reply.generateCsrf();
    // 令牌不能缓存：缓存住会让同一个令牌被多页复用。
    reply.header("Cache-Control", "no-store");
    return { token };
  });
}