import type { FastifyInstance } from "fastify";
import { SESSION_COOKIE, rotateSession, setSessionCookie } from "../../lib/session.ts";
import { requireUser } from "../auth/routes.ts";
import {
  passkeyIdSchema,
  passkeyLoginOptionsSchema,
  passkeyLoginVerifySchema,
  passkeyRegistrationVerifySchema,
  passkeyRenameSchema,
} from "./schema.ts";
import {
  listPasskeysOf,
  passkeyLogin,
  passkeyLoginOptions,
  passkeyRegistrationOptions,
  registerPasskey,
  removePasskey,
  renamePasskey,
} from "./service.ts";

/**
 * 通行密钥（WebAuthn）。
 *
 * 注册/认证的挑战都落在 webauthn_challenges 表里核销，路由本身不持有状态。
 *
 * 六个接口分两拨：
 *   - 注册与管理（register/*、/passkeys）要登录，也要 CSRF 令牌；
 *   - 登录（login/*）必然匿名，靠挑战表与凭据校验自证，不需要也不该要 CSRF
 *     令牌——用户这时还没有会话，拿不到令牌。
 */

/**
 * 登录端点的限流。
 *
 * 与密码登录对齐在同一个量级：每次尝试都要浏览器里真有一把钥匙、并完成一次
 * 签名，本身比猜密码贵得多；但接口不能因为「攻击成本高」就不设上限，
 * 否则挑战表的清理与一次 ECDSA 校验就成了免费的资源消耗入口。
 */
const PASSKEY_LIMIT = { max: 10, timeWindow: "1 minute" } as const;

/** :id 来自 URL，逐字校验成 uuid 再进 SQL。 */
function passkeyIdOf(params: unknown): string {
  const id = (params as { id?: unknown } | undefined)?.id;
  return passkeyIdSchema.parse(id);
}

export async function webauthnRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/auth/passkey/register/options", async (request) => {
    const user = await requireUser(request);
    return passkeyRegistrationOptions(user);
  });

  app.post("/api/auth/passkey/register/verify", async (request, reply) => {
    const user = await requireUser(request);
    const input = passkeyRegistrationVerifySchema.parse(request.body);
    const passkey = await registerPasskey(user, input);
    // 201：这一步确实建了一条新资源（passkeys 里的一行）。
    return reply.status(201).send({ passkey });
  });

  app.post(
    "/api/auth/passkey/login/options",
    { config: { rateLimit: PASSKEY_LIMIT } },
    async (request) => {
      // 允许不带请求体：无用户名登录就是这个接口最常见的调用方式。
      const input = passkeyLoginOptionsSchema.parse(request.body ?? {});
      return passkeyLoginOptions(input);
    },
  );

  app.post(
    "/api/auth/passkey/login/verify",
    { config: { rateLimit: PASSKEY_LIMIT } },
    async (request, reply) => {
      const input = passkeyLoginVerifySchema.parse(request.body);
      const result = await passkeyLogin(input);

      // 登录成功换会话 id：与密码登录同一套防会话固定处理。
      const session = await rotateSession(request.cookies[SESSION_COOKIE], result.user.id, {
        userAgent: request.headers["user-agent"],
        ipAddress: request.ip,
      });
      setSessionCookie(reply, session.id, session.expiresAt);

      return reply.send({ user: result.user });
    },
  );

  app.get("/api/auth/passkeys", async (request) => {
    const user = await requireUser(request);
    return listPasskeysOf(user.id);
  });

  app.patch("/api/auth/passkeys/:id", async (request) => {
    const user = await requireUser(request);
    const id = passkeyIdOf(request.params);
    const input = passkeyRenameSchema.parse(request.body);
    return renamePasskey(user.id, id, input.name);
  });

  app.delete("/api/auth/passkeys/:id", async (request, reply) => {
    const user = await requireUser(request);
    await removePasskey(user.id, passkeyIdOf(request.params));
    return reply.status(204).send();
  });
}
