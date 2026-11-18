import { env } from "../../env.ts";
import type { ResolvedSettings } from "../settings/catalog.ts";

/**
 * OAuth 提供方清单：谁配了、怎么配。
 *
 * 单独成一个模块，是因为「哪些按钮该出现」有三处要问：登录页（公开配置）、
 * 后台设置页（回调地址提示）、路由注册（后端）。三处各自写一遍
 * `if (clientId && clientSecret)`，迟早会出现「按钮在、路由不在」的半残状态。
 *
 * 凭据来源是 ResolvedSettings（库优先、env 回退），所以这些函数都要求
 * 调用方把已经算好的设置传进来 —— 本模块不自己去读库，否则 boot 阶段
 * 的注册逻辑会和缓存刷新绕成环。
 */

export type OAuthProviderId = "github" | "oidc";

export interface OAuthProviderSummary {
  id: OAuthProviderId;
  /** 登录页按钮上显示的名字。 */
  name: string;
}

export interface OAuthProviderConfig extends OAuthProviderSummary {
  clientId: string;
  clientSecret: string;
  /** 授权端点所在主机，@fastify/oauth2 用它拼 authorize URL。 */
  authorizeHost: string;
  authorizePath: string;
  tokenHost: string;
  tokenPath: string;
  /** OIDC 用发现文档拿端点；GitHub 没有发现文档。 */
  discoveryIssuer?: string;
  scope: string[];
  callbackUri: string;
}

/**
 * 回调地址只由 PUBLIC_API_URL 决定，和凭据无关。
 *
 * 后台把它原样显示出来，是因为配 OAuth 应用时最容易填错的就是这一格：
 * 少一个 /api、把 9179 写成 9178、localhost 和 127.0.0.1 混用，都会让
 * 授权页报 redirect_uri_mismatch，而错误信息不会告诉你正确值是什么。
 */
export function oauthCallbackUrlOf(id: OAuthProviderId): string {
  return `${env.PUBLIC_API_URL}/api/auth/oauth/${id}/callback`;
}

/**
 * 已配置的提供方。
 *
 * 顺序即登录页按钮顺序：GitHub 在前 —— 它是这两条里用户更可能有的账号。
 */
export function configuredOAuthProviders(settings: ResolvedSettings): OAuthProviderSummary[] {
  const list: OAuthProviderSummary[] = [];
  if (settings.oauthGithubClientId && settings.oauthGithubClientSecret) {
    list.push({ id: "github", name: "GitHub" });
  }
  if (settings.oauthOidcIssuer && settings.oauthOidcClientId && settings.oauthOidcClientSecret) {
    list.push({ id: "oidc", name: settings.oauthOidcName });
  }
  return list;
}

/** 单个提供方的完整配置；没配或 id 不认识返回 null。 */
export function oauthProviderConfig(
  settings: ResolvedSettings,
  id: string,
): OAuthProviderConfig | null {
  if (id !== "github" && id !== "oidc") return null;
  const callbackUri = oauthCallbackUrlOf(id);

  if (id === "github" && settings.oauthGithubClientId && settings.oauthGithubClientSecret) {
    return {
      id: "github",
      name: "GitHub",
      clientId: settings.oauthGithubClientId,
      clientSecret: settings.oauthGithubClientSecret,
      authorizeHost: "https://github.com",
      authorizePath: "/login/oauth/authorize",
      tokenHost: "https://github.com",
      tokenPath: "/login/oauth/access_token",
      // user:email 单独申请是必须的：GitHub 的 /user 只有在用户公开邮箱时
      // 才返回 email 字段，私有邮箱必须走 /user/emails。
      scope: ["read:user", "user:email"],
      callbackUri,
    };
  }

  if (
    id === "oidc" &&
    settings.oauthOidcIssuer &&
    settings.oauthOidcClientId &&
    settings.oauthOidcClientSecret
  ) {
    return {
      id: "oidc",
      name: settings.oauthOidcName,
      clientId: settings.oauthOidcClientId,
      clientSecret: settings.oauthOidcClientSecret,
      // 端点由发现文档提供；这两个值只是占位，@fastify/oauth2 在 discovery
      // 模式下会用发现文档里的实际端点覆盖。
      authorizeHost: settings.oauthOidcIssuer,
      authorizePath: "/authorize",
      tokenHost: settings.oauthOidcIssuer,
      tokenPath: "/token",
      discoveryIssuer: settings.oauthOidcIssuer,
      scope: ["openid", "profile", "email"],
      callbackUri,
    };
  }

  return null;
}
