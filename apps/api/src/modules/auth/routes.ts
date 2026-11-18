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
import { listTitlesForUser } from "../user/titles.ts";

/**
 * 账号路由。
 *
 * 每个需要登录的接口都在这里自己调 requireUser()，而不是挂一个全局钩子。
 * 全局钩子会让人在读某个接口时看不到「这里需不需要登录」，得跳到另一处才知道；
 * 而这个项目里读接口大部分是公开的，写接口全部要登录，逐个写明更不容易漏。
 */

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

/**
 * 认证端点的限流。
 *
 * 登录是全站唯一「猜对了就给你一个会话」的入口，所以它的限额必须比
 * 公开读接口严得多：60 次/分钟足以在一小时内试 3600 个密码，
 * 而常见口令字典的首屏就有几千条。
 *
 * 5 次/分钟 = 一小时 300 次。真人打错密码不会超过这个频率，
 * 脚本则被压到几乎无收益。
 */
const LOGIN_LIMIT = { max: 5, timeWindow: "1 minute" } as const;

/** 注册更松一点（有人会连着重试用户名），但也远比读接口严。 */
const REGISTER_LIMIT = { max: 10, timeWindow: "1 minute" } as const;

/**
 * 发信限流。
 *
 * 找回密码每发一封都是一次真实的外发邮件：限得太松，这个接口就成了
 * 「用别人的邮箱地址轰炸第三方」的工具，顺带把发信额度烧光。
 * 3 次/分钟够一个人连点两次确认自己有没有输错。
 */
const MAIL_LIMIT = { max: 3, timeWindow: "1 minute" } as const;

/** 核销令牌不花钱也不发信，可以松一些；但仍然不该让人暴力试令牌。 */
const TOKEN_LIMIT = { max: 10, timeWindow: "1 minute" } as const;

/**
 * 改邮箱的限流。
 *
 * 它既是发信接口，又是「验证密码」的接口：3 分钟 3 次既够一个人发现自己
 * 输错了密码再试一次，也把「拿这个接口当密码爆破入口」压到没有收益。
 */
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

    // 登录成功后换一个新的会话 id：如果浏览器里已经有一个（比如攻击者塞的），
    // 旧的那个在 rotateSession 里被删掉，会话固定在登录这一刻失效。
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
  /**
   * 找回密码：第一步。
   *
   * 不论邮箱有没有注册过，都是 202 —— 见 service 里的说明，区分等于送一个账号枚举接口。
   */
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

  /** 验证邮箱。链接来自邮件，未登录也能点（令牌本身就是凭证）。 */
  app.post(
    "/api/auth/email/verify",
    { config: { rateLimit: TOKEN_LIMIT } },
    async (request, reply) => {
      const input = verifyEmailSchema.parse(request.body);
      return reply.send(await verifyEmail(input.token));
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

  /**
   * 改邮箱：第一步。
   *
   * 有密码的账号要在这里再过一次密码：会话可能是别人浏览器里留着的，
   * 而改邮箱是接管账号的第一步。这一步通过后并不会立即改地址 ——
   * 得等新地址收到的那封信被点开。
   */
  app.post(
    "/api/auth/email/change",
    { config: { rateLimit: EMAIL_CHANGE_LIMIT } },
    async (request, reply) => {
      const user = await requireUser(request);
      const input = emailChangeSchema.parse(request.body);
      return reply.status(202).send(await requestEmailChange(user.id, input));
    },
  );

  /** 改邮箱：第二步。链接来自新邮箱，未登录也能点（令牌本身就是凭证）。 */
  app.post(
    "/api/auth/email/change/confirm",
    { config: { rateLimit: TOKEN_LIMIT } },
    async (request, reply) => {
      const input = confirmEmailChangeSchema.parse(request.body);
      return reply.send(await confirmEmailChange(input.token));
    },
  );

  /** 撤销待确认的改邮箱。没记录也是 204：结果状态已经成立。 */
  app.delete("/api/auth/email/change", async (request, reply) => {
    const user = await requireUser(request);
    await cancelEmailChange(user.id);
    return reply.status(204).send();
  });

  /**
   * 会话列表 / 踢线。
   *
   * 用 cookie 里的会话 id 判断「哪条是当前这条」——不额外存一份映射，
   * 因为它就在这里，再存一份只会多一个会不一致的地方。
   */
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
      // 未登录不是错误。前端靠 200 + user:null 决定显示登录按钮还是头像，
      // 返回 401 会逼它在每个请求上写 try/catch。
      return reply.send({ user: null });
    }

    const sessionUser = await currentUser(request);
    if (!sessionUser) {
      clearSessionCookie(reply);
      return reply.send({ user: null });
    }

    return reply.send({ user: await me(sessionUser.id) });
  });

  /**
   * 自己能选的头衔。
   *
   * 返回的是「已经够得到的」，不是全量名单：把够不到的那些一起给出去，
   * 用户点一下就会收到 422，那是一个本来可以避免的失败。
   */
  app.get("/api/users/me/titles", async (request) => {
    const user = await requireUser(request);
    return listTitlesForUser(user.id);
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

  /**
   * 给还没有密码的账号设一个密码（第三方登录建出来的那种）。
   *
   * 已有密码的人不走这里：那条路要验旧密码，见上面的 PUT /api/users/me/password。
   */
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
