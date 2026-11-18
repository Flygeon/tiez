import oauth2 from "@fastify/oauth2";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { env } from "../../env.ts";
import {
  SESSION_COOKIE,
  currentUser,
  rotateSession,
  setSessionCookie,
} from "../../lib/session.ts";
import { requireUser } from "../auth/routes.ts";
import { getSettings } from "../settings/service.ts";
import { configuredOAuthProviders, oauthProviderConfig, type OAuthProviderId } from "./providers.ts";
import {
  OAuthLinkError,
  fetchGitHubProfile,
  fetchOidcProfile,
  linkOrCreateUser,
  listOAuthAccounts,
  unlinkOAuthAccount,
  type OAuthLinkResult,
} from "./service.ts";

/**
 * 第三方登录路由。
 *
 * 每个已配置的提供方注册两样东西：@fastify/oauth2 的实例（它自带
 * /start 跳转并负责 state/PKCE cookie），以及本模块的 /callback。
 * 未配置的提供方连路由都不存在 —— 「按钮在、路由不在」这种半残状态
 * 在 providers.ts 里就已经排掉了。
 */

interface OAuth2Namespace {
  getAccessTokenFromAuthorizationCodeFlow(
    request: FastifyRequest,
  ): Promise<{ token: { access_token: string } }>;
}

/**
 * 取插件挂在 app 上的命名空间。
 *
 * 插件按 name 装饰成 oauth2<Name>，name 是运行时变量（"github" / "oidc"），
 * TypeScript 的模板字面量索引签名认不出运行时字符串，这里收窄一次。
 */
function oauth2NamespaceOf(app: FastifyInstance, id: OAuthProviderId): OAuth2Namespace {
  const key = id === "github" ? "oauth2Github" : "oauth2Oidc";
  const namespace = (app as unknown as Record<string, OAuth2Namespace | undefined>)[key];
  if (!namespace) throw new Error(`缺少第三方登录插件：${key}`);
  return namespace;
}

/** 失败时回登录页的错误短码；上游原文不进 URL。 */
function oauthErrorCode(error: unknown): string {
  return error instanceof OAuthLinkError ? error.code : "oauth_failed";
}

function redirectToLogin(reply: FastifyReply, code: string): FastifyReply {
  return reply.redirect(`${env.WEB_ORIGIN}/login?oauth_error=${code}`);
}

/**
 * 授权成功后的落点。
 *
 * 「绑定」与「登录」的区别就在这一处：绑定是给已登录的人加一把钥匙，
 * 会话没变，所以回设置页；登录要换人，必须轮换会话 id（防会话固定）。
 */
async function finishAuthorization(
  request: FastifyRequest,
  reply: FastifyReply,
  result: OAuthLinkResult,
): Promise<FastifyReply> {
  if (result.outcome === "linked") {
    return reply.redirect(`${env.WEB_ORIGIN}/settings`);
  }

  const session = await rotateSession(request.cookies[SESSION_COOKIE], result.userId, {
    userAgent: request.headers["user-agent"],
    ipAddress: request.ip,
  });
  setSessionCookie(reply, session.id, session.expiresAt);

  return reply.redirect(`${env.WEB_ORIGIN}/`);
}

export async function oauthRoutes(app: FastifyInstance): Promise<void> {
  const secureCookies = env.NODE_ENV === "production";

  // 凭据存在库里，而这里必须在 listen 之前装配好路由 ——
  // 所以启动时读一次；后台保存凭据后要重启才生效，后台会提示这一点。
  const settings = await getSettings();

  for (const provider of configuredOAuthProviders(settings)) {
    const config = oauthProviderConfig(settings, provider.id);
    if (!config) continue;

    await app.register(oauth2, {
      name: provider.id,
      scope: config.scope,
      credentials: config.discoveryIssuer
        ? { client: { id: config.clientId, secret: config.clientSecret } }
        : {
            client: { id: config.clientId, secret: config.clientSecret },
            auth: {
              authorizeHost: config.authorizeHost,
              authorizePath: config.authorizePath,
              tokenHost: config.tokenHost,
              tokenPath: config.tokenPath,
            },
          },
      callbackUri: config.callbackUri,
      startRedirectPath: `/api/auth/oauth/${provider.id}/start`,
      // 每个提供方一份独立的 state / verifier cookie：同名 cookie 会让
      // 「先点 GitHub、再点 SSO」的两次授权互相踩掉对方的状态。
      redirectStateCookieName: `oauth2_state_${provider.id}`,
      verifierCookieName: `oauth2_verifier_${provider.id}`,
      cookie: { httpOnly: true, sameSite: "lax", secure: secureCookies },
      ...(config.discoveryIssuer
        ? {
            discovery: { issuer: config.discoveryIssuer },
            // OIDC 规范要求公共客户端用 PKCE；GitHub 的 OAuth App 不认这套参数。
            pkce: "S256" as const,
          }
        : {}),
    });

    app.get(`/api/auth/oauth/${provider.id}/callback`, async (request, reply) => {
      try {
        const { token } = await oauth2NamespaceOf(app, provider.id)
          .getAccessTokenFromAuthorizationCodeFlow(request);

        const profile = config.discoveryIssuer
          ? await fetchOidcProfile(config, token.access_token)
          : await fetchGitHubProfile(token.access_token);

        const current = await currentUser(request);
        const result = await linkOrCreateUser({
          provider: provider.id,
          profile,
          currentUserId: current?.id ?? null,
        });

        return await finishAuthorization(request, reply, result);
      } catch (error) {
        request.log.warn({ err: error, provider: provider.id }, "第三方登录失败");
        return redirectToLogin(reply, oauthErrorCode(error));
      }
    });
  }

  /**
   * 没配置的提供方也留一条兜底。
   *
   * 用户手上的链接可能来自提供方后台（回调地址填错）或旧书签，
   * 这时候回 400 比 Fastify 默认的 404 更接近事实：请求本身不成立。
   */
  app.get<{ Params: { provider: string } }>(
    "/api/auth/oauth/:provider/callback",
    async (_request, reply) =>
      reply.code(400).send({
        error: {
          code: "validation_failed",
          message: "不支持的第三方登录方式",
        },
      }),
  );

  app.get("/api/auth/oauth/accounts", async (request) => {
    const user = await requireUser(request);
    return { accounts: await listOAuthAccounts(user.id) };
  });

  app.delete<{ Params: { provider: string } }>(
    "/api/auth/oauth/accounts/:provider",
    async (request, reply) => {
      const user = await requireUser(request);
      await unlinkOAuthAccount(user.id, request.params.provider);
      return reply.code(204).send();
    },
  );
}
