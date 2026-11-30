/** 一次性令牌：明文只在邮件出现一次，库里存 sha256，核销用带条件的 update 防重复使用 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { authTokens } from "../../db/schema.ts";

export type AuthTokenKind = "password_reset" | "email_verify";

/** 找回密码：短。链接躺在邮箱里，人一转身就过期，总比被人翻出来时还有效好。 */
export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

/** 验证码：短。6 位数字摆在邮件正文里，被人翻出来时最好已经过期。 */
export const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

/** 验证码只有 6 位，不掺用户 id 的话两个人同时撞上同一个码会互相核销 */
export function hashEmailCode(userId: string, raw: string): string {
  return createHash("sha256").update(userId + ":" + raw).digest("hex");
}

/** 生成 6 位数字验证码并写入 auth_tokens；同一人同类只保留最新一条 */
export async function issueEmailCode(userId: string, kind: AuthTokenKind): Promise<string> {
  const raw = randomInt(0, 1_000_000).toString().padStart(6, "0");

  await db
    .delete(authTokens)
    .where(and(eq(authTokens.userId, userId), eq(authTokens.kind, kind), isNull(authTokens.usedAt)));

  await db.insert(authTokens).values({
    userId,
    kind,
    tokenHash: hashEmailCode(userId, raw),
    expiresAt: new Date(Date.now() + EMAIL_CODE_TTL_MS),
  });

  return raw;
}

/** 核销验证码：按 userId 限定，所以两个人拿到同一个码也各核销各的 */
export async function consumeEmailCode(
  userId: string,
  raw: string,
  kind: AuthTokenKind,
): Promise<boolean> {
  if (!raw) return false;

  const rows = await db
    .update(authTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(authTokens.userId, userId),
        eq(authTokens.tokenHash, hashEmailCode(userId, raw)),
        eq(authTokens.kind, kind),
        isNull(authTokens.usedAt),
        gt(authTokens.expiresAt, new Date()),
      ),
    )
    .returning({ id: authTokens.id });

  return rows.length > 0;
}

/** 签发前删掉同一人同类未用令牌，保证只有最后一封邮件里的链接有效 */
export async function issueAuthToken(
  userId: string,
  kind: AuthTokenKind,
  ttlMs: number,
): Promise<string> {
  const raw = randomBytes(32).toString("base64url");

  await db
    .delete(authTokens)
    .where(and(eq(authTokens.userId, userId), eq(authTokens.kind, kind), isNull(authTokens.usedAt)));

  await db.insert(authTokens).values({
    userId,
    kind,
    tokenHash: hashToken(raw),
    expiresAt: new Date(Date.now() + ttlMs),
  });

  return raw;
}

/** 核销令牌：无效 / 过期 / 已用都返回 null，不区分以免暴露令牌存在 */
export async function consumeAuthToken(
  raw: string,
  kind: AuthTokenKind,
): Promise<string | null> {
  if (!raw) return null;

  const rows = await db
    .update(authTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(authTokens.tokenHash, hashToken(raw)),
        eq(authTokens.kind, kind),
        isNull(authTokens.usedAt),
        gt(authTokens.expiresAt, new Date()),
      ),
    )
    .returning({ userId: authTokens.userId });

  return rows[0]?.userId ?? null;
}
