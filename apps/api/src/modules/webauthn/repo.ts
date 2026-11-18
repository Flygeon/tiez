import { and, desc, eq, gt, isNull, lt, sql, type SQL } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { passkeys, webauthnChallenges } from "../../db/schema.ts";

/**
 * 通行密钥的数据访问。
 *
 * 这里只做事实：按凭据取一行、插一行、核销一条挑战。
 * 「这个断言合不合法」是 service 的事——repo 不碰密码学，也不碰 @simplewebauthn。
 */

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

/**
 * 按凭据 id 反查。
 *
 * 认证时这是**唯一**能确定「这条断言是谁的」的入口：无用户名登录时服务端
 * 事先不知道用户是谁，浏览器只给凭据 id。
 */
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

/**
 * 改名 / 删除都带 user_id 条件。
 *
 * 不带的后果是：知道别人通行密钥 id 的人能改掉或删掉对方的凭据 —— id 是 uuid，
 * 但把安全寄托在「猜不到」上，等于没有这一层。
 */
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

/**
 * 认证成功后的计数器与「上次使用」。
 *
 * 计数器只增不减这件事由 service 判：它要先拿旧值比对，才能发现克隆认证器。
 * 这里直接写新值。
 */
export async function touchPasskey(id: string, counter: number): Promise<void> {
  await db
    .update(passkeys)
    .set({ counter, lastUsedAt: new Date() })
    .where(eq(passkeys.id, id));
}

export type ChallengeKind = "registration" | "authentication";

/**
 * 清掉早已过期的挑战。
 *
 * 挑战是一张只增不减的表：每次点「用通行密钥登录」都插一行，而浏览器放弃
 * 一次就会留下一行没人核销的记录。留一天的余量（够排查问题），更早的删掉。
 */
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

/**
 * 核销一条挑战，返回它的原文；没有可用的就返回 null。
 *
 * 「可用」= 同类型、没用过、没过期。注册时必须匹配到本人（挑战是发给某个
 * 已登录账号的）；认证时先找本人的，找不到再退回到「无用户名」那条 ——
 * 后者发起时服务端还不知道是谁，只能靠凭据 id 在核销时反查。
 *
 * 选中之后再用 used_at is null 条件更新回去：两个请求同时拿到同一行时，
 * 只有一个能更新成功，另一个拿 null 失败。宁可让一次重试失败，也不能让
 * 同一个挑战被用两次（那就是重放）。
 */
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

/** 给测试与排障用：这个账号手上还有几条没核销的挑战。 */
export async function pendingChallengeCount(userId: string, kind: ChallengeKind): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(webauthnChallenges)
    .where(
      and(
        eq(webauthnChallenges.userId, userId),
        eq(webauthnChallenges.kind, kind),
        isNull(webauthnChallenges.usedAt),
      ),
    );
  return rows[0]?.count ?? 0;
}
