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

/**
 * 第三方登录的业务逻辑。
 *
 * 这里只做两件事：把「上游给的资料」归一成 OAuthProfile，把「这个资料该落到
 * 哪个账号」按固定顺序判完。取 token 与重定向留在 routes.ts —— 那些是 HTTP
 * 细节，而绑定判断需要能脱离 HTTP 单测。
 */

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

/**
 * 绑定结果。
 *
 * "linked" 只表示「这次是把新方式挂到当前登录的用户身上」——这种情况不该
 * 轮换会话，也不该把人从设置页踹走。其余两种都要建一个新会话。
 */
export type OAuthLinkOutcome = "login" | "linked" | "created";

export interface OAuthLinkResult {
  userId: string;
  outcome: OAuthLinkOutcome;
}

export type OAuthLinkErrorCode = "no_email" | "account_deleted";

/**
 * 可预期的绑定失败。
 *
 * 单独一个类型，是因为路由要把这几种情况变成登录页上的短码
 * （?oauth_error=no_email），而不是 500。上游错误原文不进 URL。
 */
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

/**
 * 写一条绑定记录；撞唯一索引时返回 false。
 *
 * 用 onConflictDoNothing 而不是先查后写：两个标签页同时完成授权时，
 * 「查不到」与「插进去」之间的空档足够让第二条路径也查不到。
 */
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

/**
 * 分配一个还没人用的 handle。
 *
 * 先试原名，再试 name-2、name-3…… 都不行才用随机后缀。
 * 上游登录名和站内 handle 抢同一个名字是常态（linzhiyuan 在哪都叫这个），
 * 直接冲突报错等于把「GitHub 名字太常见」变成登录失败。
 */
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

/**
 * 按固定顺序决定这次授权落到哪个账号。
 *
 * 顺序是安全边界，不是偏好：
 * 1. 这个上游账号已经绑过谁 —— 认绑定关系，不再看邮箱；
 * 2. 当前已登录 —— 当成「在设置页加一种登录方式」；
 * 3. 邮箱能对上且上游声明已验证 —— 当成同一个人的另一种登录方式；
 * 4. 都没有 —— 建新号。
 *
 * 第 3 步先决条件「上游声明已验证」不能省：拿一个没验证的邮箱去认领站内账号，
 * 等于上游谁能填这个邮箱，谁就能登进别人的号。
 */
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
    // 没有可用邮箱就不建号：站内 accounts.email 是必填的，而编一个假邮箱
    // 会让「找回密码」「邮件通知」全部对着一个不存在的地址发信。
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
    // 并发注册同一个邮箱时，唯一索引会先一步拦住。这时另一条路径已经建好账号，
    // 直接把这次授权挂上去，比回一个 500 更符合用户预期。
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

/**
 * GitHub 的资料。
 *
 * /user 的 email 只有用户公开邮箱时才有值；私有邮箱必须再问 /user/emails。
 * 那边一次返回全部邮箱（含主邮箱与验证状态），取「primary && verified」那条。
 * 两处都不给就按没有邮箱处理 —— 不能拿 login 拼一个 user@github 出来。
 */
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

/**
 * OIDC 的资料。
 *
 * 端点从发现文档取，token 里的 id_token 不解析：签名校验、iss/aud 校验、
 * 算法白名单全得自己做一遍，而 userinfo 端点返回的是同一批字段的已签名副本
 * （传输层由 TLS 保护），用后者是标准做法。
 */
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

/**
 * 解绑一个第三方账号。
 *
 * 解绑本身是删除一行，但删之前必须确认「删完还进得来」：没有密码、没有别的
 * 第三方绑定、也没有通行密钥，这一行就是这个人进站的唯一钥匙。返回 409 而不是
 * 删掉，是因为删掉之后他能做的只有重新注册 —— 而那个账号里的东西全在旧号里。
 */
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
