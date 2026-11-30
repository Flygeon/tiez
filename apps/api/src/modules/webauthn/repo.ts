import { and, desc, eq, gt, isNull, lt, type SQL } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { passkeys, webauthnChallenges } from "../../db/schema.ts";

/** 通行密钥数据访问：只读写行，不碰密码学与 @simplewebauthn */

export interface PasskeyRow {
  id: string;
  userId: string;
  credentialId: string;
  /** COSE 公钥的 base64url。 */
  publicKey: string;
  counter: number;
  /** 逗号分隔的认证器传输方式；null = 认证器没报。 */
  transports: string | null;
  deviceType: string;
  backedUp: boolean;
  name: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

const PASSKEY_COLUMNS = {
  id: passkeys.id,
  userId: passkeys.userId,
  credentialId: passkeys.credentialId,
  publicKey: passkeys.publicKey,
  counter: passkeys.counter,
  transports: passkeys.transports,
  deviceType: passkeys.deviceType,
  backedUp: passkeys.backedUp,
  name: passkeys.name,
  createdAt: passkeys.createdAt,
  lastUsedAt: passkeys.lastUsedAt,
};

/** 某个人的全部通行密钥，新加的在前——设置页第一眼看到的是刚绑的那把。 */
export async function listPasskeys(userId: string): Promise<PasskeyRow[]> {
  return db
    .select(PASSKEY_COLUMNS)
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .orderBy(desc(passkeys.createdAt));
}

/** 认证时唯一能确定断言归属的入口：无用户名登录只有凭据 id */
export async function findPasskeyByCredentialId(credentialId: string): Promise<PasskeyRow | null> {
  const rows = await db
    .select(PASSKEY_COLUMNS)
    .from(passkeys)
    .where(eq(passkeys.credentialId, credentialId))
    .limit(1);
  return rows[0] ?? null;
}

export interface NewPasskey {
  userId: string;
  credentialId: string;
  publicKey: string;
  counter: number;
  transports: string | null;
  deviceType: string;
  backedUp: boolean;
  name: string;
}

export async function insertPasskey(input: NewPasskey): Promise<PasskeyRow> {
  const rows = await db.insert(passkeys).values(input).returning(PASSKEY_COLUMNS);
  const row = rows[0];
  if (!row) throw new Error("插入通行密钥后没有返回行");
  return row;
}

/** 改名与删除都带 user_id 条件，安全不能寄托在 uuid 猜不到上 */
export async function updatePasskeyName(
  userId: string,
  id: string,
  name: string,
): Promise<PasskeyRow | null> {
  const rows = await db
    .update(passkeys)
    .set({ name })
    .where(and(eq(passkeys.id, id), eq(passkeys.userId, userId)))
    .returning(PASSKEY_COLUMNS);
  return rows[0] ?? null;
}

export async function deletePasskey(userId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(passkeys)
    .where(and(eq(passkeys.id, id), eq(passkeys.userId, userId)))
    .returning({ id: passkeys.id });
  return rows.length > 0;
}

/** 直接写新计数器，只增不减由 service 比对旧值判断 */
export async function touchPasskey(id: string, counter: number): Promise<void> {
  await db
    .update(passkeys)
    .set({ counter, lastUsedAt: new Date() })
    .where(eq(passkeys.id, id));
}

export type ChallengeKind = "registration" | "authentication";

/** 清掉一天前过期的挑战，挑战表只增不减 */
async function pruneChallenges(): Promise<void> {
  await db
    .delete(webauthnChallenges)
    .where(lt(webauthnChallenges.expiresAt, new Date(Date.now() - 24 * 60 * 60 * 1000)));
}

export async function insertChallenge(input: {
  challenge: string;
  kind: ChallengeKind;
  userId: string | null;
  expiresAt: Date;
}): Promise<void> {
  await pruneChallenges();
  await db.insert(webauthnChallenges).values(input);
}

/** 「可用」指同类型、没用过、没过期；条件更新保证同一挑战只核销一次 */
export async function consumeChallenge(
  kind: ChallengeKind,
  userId: string | null,
): Promise<string | null> {
  if (kind === "registration") {
    if (userId === null) return null;
    return takeChallenge(kind, eq(webauthnChallenges.userId, userId));
  }

  if (userId !== null) {
    const own = await takeChallenge(kind, eq(webauthnChallenges.userId, userId));
    if (own !== null) return own;
  }
  return takeChallenge(kind, isNull(webauthnChallenges.userId));
}

async function takeChallenge(
  kind: ChallengeKind,
  scope: SQL,
): Promise<string | null> {
  const rows = await db
    .select({ id: webauthnChallenges.id })
    .from(webauthnChallenges)
    .where(
      and(
        eq(webauthnChallenges.kind, kind),
        isNull(webauthnChallenges.usedAt),
        gt(webauthnChallenges.expiresAt, new Date()),
        scope,
      ),
    )
    // 同一秒里可能插了多条：id 是 uuid，按时间倒序再按 id 倒序保证顺序稳定。
    .orderBy(desc(webauthnChallenges.createdAt), desc(webauthnChallenges.id))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  const updated = await db
    .update(webauthnChallenges)
    .set({ usedAt: new Date() })
    .where(and(eq(webauthnChallenges.id, row.id), isNull(webauthnChallenges.usedAt)))
    .returning({ challenge: webauthnChallenges.challenge });

  return updated[0]?.challenge ?? null;
}
