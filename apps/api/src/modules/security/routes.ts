import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth/routes.ts";

/** 认证靠 httpOnly cookie，SameSite=Lax 挡不住同站 XSS 与旧浏览器，所以加 CSRF 双保险 */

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