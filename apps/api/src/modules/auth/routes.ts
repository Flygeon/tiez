import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { unauthorized } from "../../lib/errors.ts";
import {
  clearSessionCookie,
  currentUser,
  deleteSession,
  rotateSession,
  SESSION_COOKIE,
  setSessionCookie,
  type SessionUser,
} from "../../lib/session.ts";
import {
  changePasswordSchema,
  confirmEmailChangeSchema,
  emailChangeSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  setPasswordSchema,
  updateProfileSchema,
  verifyEmailSchema,
} from "./schema.ts";
import {
  cancelEmailChange,
  confirmEmailChange,
  requestEmailChange,
  setPassword,
} from "./email-change.ts";
import {
  changePassword,
  getSessions,
  login,
  me,
  patchProfile,
  register,
  requestPasswordReset,
  resendEmailVerification,
  resetPassword,
  revokeOtherSessions,
  revokeSession,
  verifyEmail,
} from "./service.ts";

/** 每个写接口自己调 requireUser，不挂全局钩子，方便读接口时一眼看到是否需要登录 */

export async function requireUser(request: FastifyRequest): Promise<SessionUser> {
  const user = await currentUser(request);
  if (!user) throw unauthorized("请先登录");
  return user;
}

function sessionMeta(request: FastifyRequest): { userAgent?: string; ipAddress?: string } {
  return {
    userAgent: request.headers["user-agent"],
    ipAddress: request.ip,
  };
}

/** 登录是全站唯一「猜对就给会话」的入口，限流 5 次/分钟，脚本几乎无收益 */
const LOGIN_LIMIT = { max: 5, timeWindow: "1 minute" } as const;

/** 注册更松一点（有人会连着重试用户名），但也远比读接口严。 */
const REGISTER_LIMIT = { max: 10, timeWindow: "1 minute" } as const;

/** 发信限流 3 次/分钟，否则接口会变成拿别人邮箱轰炸第三方的工具 */
const MAIL_LIMIT = { max: 3, timeWindow: "1 minute" } as const;

/** 核销令牌不花钱也不发信，可以松一些；但仍然不该让人暴力试令牌。 */
const TOKEN_LIMIT = { max: 10, timeWindow: "1 minute" } as const;

/** 改邮箱既发信又验密码，3 分钟 3 次，够发现输错也封死爆破 */
const EMAIL_CHANGE_LIMIT = { max: 3, timeWindow: "3 minutes" } as const;

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/auth/register", { config: { rateLimit: REGISTER_LIMIT } }, async (request, reply) => {
    const input = registerSchema.parse(request.body);
    const result = await register(input, sessionMeta(request));
    setSessionCookie(reply, result.session.id, result.session.expiresAt);
    return reply.status(201).send({ user: result.user });
  });

  app.post("/api/auth/login", { config: { rateLimit: LOGIN_LIMIT } }, async (request, reply) => {
    const input = loginSchema.parse(request.body);

    // 登录成功换新会话 id，旧的在 rotateSession 里删掉，防会话固定
    const previousId = request.cookies[SESSION_COOKIE];
    const result = await login(input);
    const session = await rotateSession(previousId, result.user.id, sessionMeta(request));

    setSessionCookie(reply, session.id, session.expiresAt);
    return reply.send({ user: result.user });
  });

  app.post("/api/auth/logout", async (request, reply) => {
    const id = request.cookies[SESSION_COOKIE];
    if (id) await deleteSession(id);
    clearSessionCookie(reply);
    // 登出永远是 204：即便本来就没登录，调用方也不该看到错误。
    return reply.status(204).send();
  });
  /** 找回密码第一步：不论邮箱是否注册过都回 202，区分等于账号枚举接口 */
  app.post(
    "/api/auth/password/forgot",
    { config: { rateLimit: MAIL_LIMIT } },
    async (request, reply) => {
      const input = forgotPasswordSchema.parse(request.body);
      await requestPasswordReset(input.email);
      return reply.status(202).send({ ok: true });
    },
  );

  /** 找回密码：第二步，用邮件里的令牌换新密码。 */
  app.post(
    "/api/auth/password/reset",
    { config: { rateLimit: TOKEN_LIMIT } },
    async (request, reply) => {
      const input = resetPasswordSchema.parse(request.body);
      return reply.send(await resetPassword(input.token, input.password));
    },
  );

  /** 验证邮箱：输邮件里的 6 位验证码。要登录 —— 这是「我的邮箱」而不是「某个邮箱」。 */
  app.post(
    "/api/auth/email/verify",
    { config: { rateLimit: TOKEN_LIMIT } },
    async (request, reply) => {
      const user = await requireUser(request);
      const input = verifyEmailSchema.parse(request.body);
      return reply.send(await verifyEmail(user.id, input.code));
    },
  );

  /** 重发验证邮件。要登录 —— 这是「我的邮箱」而不是「某个邮箱」。 */
  app.post(
    "/api/auth/email/resend",
    { config: { rateLimit: MAIL_LIMIT } },
    async (request, reply) => {
      const user = await requireUser(request);
      return reply.status(202).send(await resendEmailVerification(user.id));
    },
  );

  /** 绑定或换绑邮箱：验证码发到新地址，输对才生效（202 = 已发码）。 */
  app.post(
    "/api/auth/email/change",
    { config: { rateLimit: EMAIL_CHANGE_LIMIT } },
    async (request, reply) => {
      const user = await requireUser(request);
      const input = emailChangeSchema.parse(request.body);
      return reply.status(202).send(await requestEmailChange(user.id, input));
    },
  );

  /** 改邮箱：第二步，输发到新地址的 6 位验证码。要登录，码只对本人有效。 */
  app.post(
    "/api/auth/email/change/confirm",
    { config: { rateLimit: TOKEN_LIMIT } },
    async (request, reply) => {
      const user = await requireUser(request);
      const input = confirmEmailChangeSchema.parse(request.body);
      return reply.send(await confirmEmailChange(user.id, input.code));
    },
  );

  /** 撤销待确认的改邮箱。没记录也是 204：结果状态已经成立。 */
  app.delete("/api/auth/email/change", async (request, reply) => {
    const user = await requireUser(request);
    await cancelEmailChange(user.id);
    return reply.status(204).send();
  });

  /** 用 cookie 里的会话 id 判断哪条是当前这条，不额外存映射 */
  app.get("/api/auth/sessions", async (request, reply) => {
    const user = await requireUser(request);
    return reply.send({ sessions: await getSessions(user.id, request.cookies[SESSION_COOKIE]) });
  });

  app.delete("/api/auth/sessions", async (request, reply) => {
    const user = await requireUser(request);
    const current = request.cookies[SESSION_COOKIE];
    if (!current) throw unauthorized("请重新登录");
    return reply.send(await revokeOtherSessions(user.id, current));
  });

  app.delete<{ Params: { id: string } }>("/api/auth/sessions/:id", async (request, reply) => {
    const user = await requireUser(request);
    const result = await revokeSession(user.id, request.params.id, request.cookies[SESSION_COOKIE]);
    // 踢的是自己当前这条：顺手清 cookie，否则前端还带着一个已失效的 id 继续跑。
    if (result.current) clearSessionCookie(reply);
    return reply.send(result);
  });

  app.get("/api/auth/me", async (request, reply) => {
    const raw = request.cookies[SESSION_COOKIE];
    if (!raw) {
      // 未登录不是错误，回 200 + user:null，否则前端每个请求都要 try/catch
      return reply.send({ user: null });
    }

    const sessionUser = await currentUser(request);
    if (!sessionUser) {
      clearSessionCookie(reply);
      return reply.send({ user: null });
    }

    return reply.send({ user: await me(sessionUser.id) });
  });

  app.patch("/api/users/me", async (request, reply) => {
    const user = await requireUser(request);
    const input = updateProfileSchema.parse(request.body);
    return reply.send({ user: await patchProfile(user.id, input) });
  });

  app.put("/api/users/me/password", async (request, reply) => {
    const user = await requireUser(request);
    const input = changePasswordSchema.parse(request.body);
    const sessionId = request.cookies[SESSION_COOKIE];

    // 没有会话 id 说明 cookie 与库里的记录对不上，属于状态异常而不是用户输入问题。
    if (!sessionId) throw unauthorized("请重新登录");

    const result = await changePassword(user.id, sessionId, input);
    return reply.send(result);
  });

  /** 只给还没有密码的账号用；已有密码的人要走验旧密码的改密接口 */
  app.post("/api/auth/password/set", async (request, reply) => {
    const user = await requireUser(request);
    const input = setPasswordSchema.parse(request.body);
    return reply.send(await setPassword(user.id, input.newPassword));
  });
}

/** 给其它模块用：写接口要求登录且未被禁言。 */
export async function requireWritableUser(request: FastifyRequest, reply: FastifyReply): Promise<SessionUser> {
  const user = await requireUser(request);
  if (user.status === "suspended") {
    throw unauthorized("账号已被禁言，暂时不能发布内容");
  }
  void reply;
  return user;
}
