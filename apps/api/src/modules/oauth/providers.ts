import { env } from "../../env.ts";
import type { ResolvedSettings } from "../settings/catalog.ts";

/** 提供方清单唯一来源：哪些按钮出现由它决定，凭据来自调用方传入的 ResolvedSettings */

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

/** 回调地址只由 PUBLIC_API_URL 决定，与凭据无关，后台原样展示 */
export function oauthCallbackUrlOf(id: OAuthProviderId): string {
  return `${env.PUBLIC_API_URL}/api/auth/oauth/${id}/callback`;
}

/** 返回顺序即登录页按钮顺序，GitHub 在前 */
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
      // user:email 必须单独申请，否则 /user 只给公开邮箱，私有邮箱要走 /user/emails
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
      // 这两个端点只是占位，discovery 模式下会被发现文档里的实际端点覆盖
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
