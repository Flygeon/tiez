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

/** 六个接口分两拨：注册与管理要登录且要 CSRF，登录匿名且不该要 CSRF */

/** 登录端点限流 10 次/分钟，与密码登录同一量级 */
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
