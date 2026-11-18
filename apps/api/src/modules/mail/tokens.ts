/**
 * 一次性令牌的签发与核销。
 *
 * 两种用途（找回密码、验证邮箱）共用一套逻辑，差别只有有效期与 kind。
 * 明文令牌只在邮件里出现一次；库里存 sha256，核销是一条带条件的 update ——
 * 先读后写会让同一个链接被点两次时两边都成功。
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { authTokens } from "../../db/schema.ts";

export type AuthTokenKind = "password_reset" | "email_verify";

/** 找回密码：短。链接躺在邮箱里，人一转身就过期，总比被人翻出来时还有效好。 */
export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

/** 验证邮箱：长。隔一天才点开是很正常的事，让人为此重发一封只会增加烦躁。 */
export const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

/**
 * 签发一枚新令牌，返回明文（交给邮件）。
 *
 * 签发前把同一个人的同类未用令牌删掉：一个人连点三次「忘记密码」之后，
 * 应该只有最后一封邮件里的链接有效，否则邮箱里躺着三把能开的钥匙。
 */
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

/**
 * 核销一枚令牌，返回它属于谁；无效 / 过期 / 已用过都返回 null。
 *
 * 三种失败给同一个返回值是有意的：分开说等于告诉拿着链接的人
 * 「这枚令牌确实存在，只是过期了」。
 */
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
