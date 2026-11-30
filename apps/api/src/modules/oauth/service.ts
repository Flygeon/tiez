import { randomUUID } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { oauthAccounts, passkeys, users } from "../../db/schema.ts";
import { unauthorized } from "../../lib/errors.ts";
import { conflict, notFound } from "../../lib/errors.ts";
import { findUserByEmail, findUserById, handleExists } from "../auth/repo.ts";
import type { ResolvedSettings } from "../settings/catalog.ts";
import { getSettings } from "../settings/service.ts";
import { configuredOAuthProviders, type OAuthProviderConfig, type OAuthProviderId } from "./providers.ts";

/** 第三方登录业务逻辑：归一上游资料并判定落到哪个账号，HTTP 细节留给 routes */

/** 从上游拿到的、与本系统无关的账号资料。 */
export interface OAuthProfile {
  /** 上游账号的稳定 id（GitHub 的 user.id / OIDC 的 sub）。 */
  providerAccountId: string;
  /** 上游登录名，用来派生 handle。 */
  login: string | null;
  /** 上游显示名。 */
  displayName: string | null;
  /** 上游给的邮箱；没有就是 null，绝不自己编。 */
  email: string | null;
  /** 上游是否声明这个邮箱归账号本人所有。 */
  emailVerified: boolean;
}

/** "linked" 只表示挂到当前登录用户身上，这种情况不轮换会话 */
export type OAuthLinkOutcome = "login" | "linked" | "created";

export interface OAuthLinkResult {
  userId: string;
  outcome: OAuthLinkOutcome;
}

export type OAuthLinkErrorCode = "no_email" | "account_deleted";

/** 可预期的绑定失败，路由把它变成登录页短码，上游原文不进 URL */
export class OAuthLinkError extends Error {
  readonly code: OAuthLinkErrorCode;

  constructor(code: OAuthLinkErrorCode, message: string) {
    super(message);
    this.name = "OAuthLinkError";
    this.code = code;
  }
}

interface OAuthAccountRow {
  id: string;
  userId: string;
}

async function findOAuthAccount(
  provider: OAuthProviderId,
  providerAccountId: string,
): Promise<OAuthAccountRow | null> {
  const rows = await db
    .select({ id: oauthAccounts.id, userId: oauthAccounts.userId })
    .from(oauthAccounts)
    .where(
      and(
        eq(oauthAccounts.provider, provider),
        eq(oauthAccounts.providerAccountId, providerAccountId),
      ),
    )
    .limit(1);

  return rows[0] ?? null;
}

/** 用 onConflictDoNothing 而不是先查后写，两个标签页并发授权会撞窗口 */
async function insertOAuthAccount(input: {
  userId: string;
  provider: OAuthProviderId;
  providerAccountId: string;
  email: string | null;
}): Promise<boolean> {
  const rows = await db
    .insert(oauthAccounts)
    .values({
      userId: input.userId,
      provider: input.provider,
      providerAccountId: input.providerAccountId,
      email: input.email,
    })
    .onConflictDoNothing()
    .returning({ id: oauthAccounts.id });

  return rows.length > 0;
}

/** 把上游登录名变成站内 handle：小写、只留 a-z0-9_-、最多 24 位。 */
function normalizeHandle(raw: string | null): string {
  const normalized = (raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 24);

  return normalized.length > 0 ? normalized : "user";
}

/** 先试原名再试 name-2 到 name-50，都不行才用随机后缀 */
async function allocateHandle(raw: string | null): Promise<string> {
  const base = normalizeHandle(raw);

  for (let attempt = 1; attempt <= 50; attempt += 1) {
    const candidate = attempt === 1 ? base : `${base}-${attempt}`;
    if (!(await handleExists(candidate))) return candidate;
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = `${base}-${randomUUID().slice(0, 6)}`;
    if (!(await handleExists(candidate))) return candidate;
  }

  throw new Error("无法为第三方账号分配用户名");
}

function displayNameOf(profile: OAuthProfile, handle: string): string {
  const candidate = (profile.displayName ?? profile.login ?? "").trim();
  return (candidate.length > 0 ? candidate : handle).slice(0, 64);
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

function verifiedEmailOf(profile: OAuthProfile): string | null {
  const email = profile.email?.trim();
  if (!email) return null;
  return profile.emailVerified ? email : null;
}

async function assertLoginable(userId: string): Promise<void> {
  const row = await findUserById(userId);
  if (!row || row.status === "deleted") {
    throw new OAuthLinkError("account_deleted", "这个账号已注销");
  }
}

/** 绑定顺序是安全边界：先认已绑定，再认当前登录，最后才认上游已验证邮箱，未验证邮箱不得认领账号 */
export async function linkOrCreateUser(input: {
  provider: OAuthProviderId;
  profile: OAuthProfile;
  currentUserId?: string | null;
}): Promise<OAuthLinkResult> {
  const { provider, profile } = input;
  const email = profile.email?.trim() || null;

  const bound = await findOAuthAccount(provider, profile.providerAccountId);
  if (bound) {
    await assertLoginable(bound.userId);
    await db
      .update(oauthAccounts)
      .set({ lastLoginAt: new Date(), email: email ?? undefined })
      .where(eq(oauthAccounts.id, bound.id));
    return { userId: bound.userId, outcome: "login" };
  }

  if (input.currentUserId) {
    await assertLoginable(input.currentUserId);
    const inserted = await insertOAuthAccount({
      userId: input.currentUserId,
      provider,
      providerAccountId: profile.providerAccountId,
      email,
    });

    if (inserted) return { userId: input.currentUserId, outcome: "linked" };

    // 插不进去说明另一个请求刚刚绑好了同一个上游账号：按已绑定处理。
    const raced = await findOAuthAccount(provider, profile.providerAccountId);
    if (raced) {
      await assertLoginable(raced.userId);
      return { userId: raced.userId, outcome: "login" };
    }
    throw new Error("绑定第三方账号失败");
  }

  const trustedEmail = verifiedEmailOf(profile);

  if (trustedEmail) {
    const existing = await findUserByEmail(trustedEmail);
    if (existing) {
      await assertLoginable(existing.id);
      const inserted = await insertOAuthAccount({
        userId: existing.id,
        provider,
        providerAccountId: profile.providerAccountId,
        email,
      });

      if (!inserted) {
        const raced = await findOAuthAccount(provider, profile.providerAccountId);
        if (raced) {
          await assertLoginable(raced.userId);
          return { userId: raced.userId, outcome: "login" };
        }
        throw new Error("绑定第三方账号失败");
      }

      return { userId: existing.id, outcome: "login" };
    }
  }

  if (!trustedEmail) {
    // 没有可用邮箱就不建号：编一个假邮箱会让找回密码与通知全部发往不存在地址
    throw new OAuthLinkError("no_email", "第三方账号没有可用邮箱");
  }

  const handle = await allocateHandle(profile.login);
  const displayName = displayNameOf(profile, handle);

  let createdId: string;
  try {
    const rows = await db
      .insert(users)
      .values({
        handle,
        displayName,
        email: trustedEmail,
        // 没有密码：password_hash 为 null 是「这个号只能用第三方登录」的表示。
        passwordHash: null,
        emailVerifiedAt: new Date(),
      })
      .returning({ id: users.id });

    const row = rows[0];
    if (!row) throw new Error("插入账号后没有返回行");
    createdId = row.id;
  } catch (error) {
    // 并发注册同一邮箱时唯一索引先拦住，把本次授权挂到已建好的账号上
    if (!isUniqueViolation(error)) throw error;

    const existing = await findUserByEmail(trustedEmail);
    if (!existing) throw error;
    await assertLoginable(existing.id);

    const inserted = await insertOAuthAccount({
      userId: existing.id,
      provider,
      providerAccountId: profile.providerAccountId,
      email,
    });
    if (!inserted) {
      const raced = await findOAuthAccount(provider, profile.providerAccountId);
      if (raced) {
        await assertLoginable(raced.userId);
        return { userId: raced.userId, outcome: "login" };
      }
      throw error;
    }

    return { userId: existing.id, outcome: "login" };
  }

  const inserted = await insertOAuthAccount({
    userId: createdId,
    provider,
    providerAccountId: profile.providerAccountId,
    email,
  });

  if (!inserted) {
    // 极端并发：账号已建好但绑定记录被别人抢先写了。保留账号，按已绑定处理。
    const raced = await findOAuthAccount(provider, profile.providerAccountId);
    if (raced) return { userId: raced.userId, outcome: "login" };
    throw new Error("绑定第三方账号失败");
  }

  return { userId: createdId, outcome: "created" };
}

/** GitHub 私有邮箱必须走 /user/emails 取 primary 且 verified 的那条，不能自己拼 */
export async function fetchGitHubProfile(accessToken: string): Promise<OAuthProfile> {
  const user = await githubJson<GitHubUser>("/user", accessToken);
  let email = user.email?.trim() || null;

  if (!email) {
    const emails = await githubJson<GitHubEmail[]>("/user/emails", accessToken);
    const primary = emails.find((entry) => entry.primary && entry.verified);
    email = primary?.email ?? null;
  }

  return {
    providerAccountId: String(user.id),
    login: user.login,
    displayName: user.name,
    email,
    emailVerified: email !== null,
  };
}

interface GitHubUser {
  id: number;
  login: string;
  name: string | null;
  email: string | null;
}

interface GitHubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

async function githubJson<T>(path: string, accessToken: string): Promise<T> {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/vnd.github+json",
      "user-agent": "tiez-bbs",
      "x-github-api-version": "2022-11-28",
    },
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) throw new Error(`GitHub 返回 ${response.status}`);
  return (await response.json()) as T;
}

interface OidcDiscovery {
  userinfo_endpoint?: string;
}

interface OidcUserInfo {
  sub: string;
  preferred_username?: string;
  name?: string;
  email?: string;
  email_verified?: boolean | string;
}

/** OIDC 用发现文档与 userinfo 端点，不解析 id_token，避免自己做签名与 iss/aud 校验 */
export async function fetchOidcProfile(
  config: OAuthProviderConfig,
  accessToken: string,
): Promise<OAuthProfile> {
  const issuer = (config.discoveryIssuer ?? config.tokenHost).replace(/\/+$/, "");
  const discovery = await getJson<OidcDiscovery>(`${issuer}/.well-known/openid-configuration`);

  if (!discovery.userinfo_endpoint) {
    throw new Error("OIDC 发现文档缺少 userinfo_endpoint");
  }

  const info = await getJson<OidcUserInfo>(discovery.userinfo_endpoint, accessToken);
  const email = info.email?.trim() || null;

  return {
    providerAccountId: info.sub,
    login: info.preferred_username?.trim() || null,
    displayName: info.name?.trim() || info.preferred_username?.trim() || null,
    email,
    emailVerified: info.email_verified === true || info.email_verified === "true",
  };
}

async function getJson<T>(url: string, accessToken?: string): Promise<T> {
  const response = await fetch(url, {
    headers: accessToken
      ? { authorization: `Bearer ${accessToken}`, accept: "application/json" }
      : { accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) throw new Error(`请求 ${url} 返回 ${response.status}`);
  return (await response.json()) as T;
}

/** 设置页里的一行绑定。形状与前端 lib/types.ts 的 OAuthAccountSummary 一致。 */
export interface OAuthAccountSummary {
  provider: string;
  name: string;
  createdAt: string;
  lastLoginAt: string | null;
}

function providerDisplayName(settings: ResolvedSettings, provider: string): string {
  return configuredOAuthProviders(settings).find((entry) => entry.id === provider)?.name ?? provider;
}

/** 当前用户绑定的第三方账号。 */
export async function listOAuthAccounts(userId: string): Promise<OAuthAccountSummary[]> {
  const rows = await db
    .select({
      provider: oauthAccounts.provider,
      createdAt: oauthAccounts.createdAt,
      lastLoginAt: oauthAccounts.lastLoginAt,
    })
    .from(oauthAccounts)
    .where(eq(oauthAccounts.userId, userId))
    .orderBy(oauthAccounts.createdAt);

  const settings = await getSettings();

  return rows.map((row) => ({
    provider: row.provider,
    name: providerDisplayName(settings, row.provider),
    createdAt: row.createdAt.toISOString(),
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
  }));
}

/** 解绑前必须确认还有别的登录方式，否则回 409 而不是删掉唯一钥匙 */
export async function unlinkOAuthAccount(userId: string, provider: string): Promise<void> {
  const rows = await db
    .select({ id: oauthAccounts.id })
    .from(oauthAccounts)
    .where(and(eq(oauthAccounts.userId, userId), eq(oauthAccounts.provider, provider)))
    .limit(1);

  const account = rows[0];
  if (!account) throw notFound("没有绑定这个登录方式");

  const [user, others, keys] = await Promise.all([
    findUserById(userId),
    db
      .select({ id: oauthAccounts.id })
      .from(oauthAccounts)
      .where(and(eq(oauthAccounts.userId, userId), ne(oauthAccounts.provider, provider))),
    db.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.userId, userId)),
  ]);

  if (!user) throw unauthorized("请先登录");

  if (!user.passwordHash && others.length === 0 && keys.length === 0) {
    throw conflict("这是你唯一的登录方式");
  }

  await db.delete(oauthAccounts).where(eq(oauthAccounts.id, account.id));
}
