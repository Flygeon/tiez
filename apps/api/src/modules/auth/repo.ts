import { and, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { sessions, users } from "../../db/schema.ts";

/**
 * 账号的数据访问。
 *
 * 这里只做「按某个条件取一行 / 写一行」，不含任何业务判断。
 * 「重复注册该报哪个错」是 service 的事——repo 只管事实：这个 handle 存在吗。
 */

export interface UserCredentialRow {
  id: string;
  handle: string;
  displayName: string;
  email: string;
  /** null = 走 OAuth 建出来、从没设过密码的账号。 */
  passwordHash: string | null;
  role: "member" | "veteran" | "moderator" | "admin";
  status: "active" | "suspended" | "deleted";
  trustLevel: number;
  bio: string | null;
  avatarUrl: string | null;
  emailVerifiedAt: Date | null;
}

const CREDENTIAL_COLUMNS = {
  id: users.id,
  handle: users.handle,
  displayName: users.displayName,
  email: users.email,
  passwordHash: users.passwordHash,
  role: users.role,
  status: users.status,
  trustLevel: users.trustLevel,
  bio: users.bio,
  avatarUrl: users.avatarUrl,
  emailVerifiedAt: users.emailVerifiedAt,
};

/**
 * 按 handle 或邮箱取账号。
 *
 * 两条路都走 lower() 比较：唯一索引建在 lower(handle) 上，
 * 这里写成等值比较才用得上索引；写成 handle = $1 会全表扫。
 */
export async function findUserByIdentifier(identifier: string): Promise<UserCredentialRow | null> {
  const rows = await db
    .select(CREDENTIAL_COLUMNS)
    .from(users)
    .where(
      sql`lower(${users.handle}) = lower(${identifier}) or lower(${users.email}) = lower(${identifier})`,
    )
    .limit(1);

  return rows[0] ?? null;
}

export async function findUserById(id: string): Promise<UserCredentialRow | null> {
  const rows = await db.select(CREDENTIAL_COLUMNS).from(users).where(eq(users.id, id)).limit(1);
  return rows[0] ?? null;
}

/**
 * 按邮箱查账号。
 *
 * 找回密码用它。查不到也要装作查到了 —— 见 auth/service.ts 里的说明。
 */
export async function findUserByEmail(email: string): Promise<UserCredentialRow | null> {
  const rows = await db
    .select(CREDENTIAL_COLUMNS)
    .from(users)
    .where(sql`lower(${users.email}) = lower(${email})`)
    .limit(1);

  return rows[0] ?? null;
}

/** 标记邮箱已验证。重复调用是幂等的：第二次不该把时间往前挪。 */
export async function markEmailVerified(userId: string): Promise<void> {
  await db
    .update(users)
    .set({ emailVerifiedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)));
}

export async function handleExists(handle: string): Promise<boolean> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.handle}) = lower(${handle})`)
    .limit(1);
  return rows.length > 0;
}

export async function emailExists(email: string): Promise<boolean> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = lower(${email})`)
    .limit(1);
  return rows.length > 0;
}

export async function insertUser(input: {
  handle: string;
  displayName: string;
  email: string;
  passwordHash: string;
}): Promise<{ id: string; handle: string; displayName: string }> {
  const rows = await db
    .insert(users)
    .values({
      handle: input.handle,
      displayName: input.displayName,
      email: input.email,
      passwordHash: input.passwordHash,
    })
    .returning({ id: users.id, handle: users.handle, displayName: users.displayName });

  const row = rows[0];
  if (!row) throw new Error("插入账号后没有返回行");
  return row;
}

export async function updateProfile(
  userId: string,
  patch: { displayName?: string; bio?: string; handle?: string; avatarUrl?: string | null },
): Promise<void> {
  await db
    .update(users)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(users.id, userId));
}

export async function updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
  await db
    .update(users)
    .set({ passwordHash, updatedAt: new Date() })
    .where(eq(users.id, userId));
}

/**
 * 改密码后踢掉其它会话。
 *
 * keepSessionId 是当前这次请求的会话——把用户自己也踢下线会让人以为改密码失败了。
 */
/**
 * 列出仍然有效的会话。
 *
 * 过期行不返回：用户看到「3 台设备登录中」里有一条早已失效的记录，
 * 只会让他以为账号被人占着。清理过期行是另一件事（见 sessions_expires_at_idx）。
 */
export interface SessionListRow {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  userAgent: string | null;
  ipAddress: string | null;
}

export async function listSessions(userId: string): Promise<SessionListRow[]> {
  return db
    .select({
      id: sessions.id,
      createdAt: sessions.createdAt,
      expiresAt: sessions.expiresAt,
      userAgent: sessions.userAgent,
      ipAddress: sessions.ipAddress,
    })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, new Date())))
    .orderBy(desc(sessions.createdAt));
}

/**
 * 踢掉某一个会话。
 *
 * 条件里带 user_id：不这样的话，知道别人会话 id 的人就能把对方踢下线
 * （会话 id 是高熵随机值，但这个判断不该依赖「猜不到」）。
 */
export async function revokeSession(userId: string, sessionId: string): Promise<boolean> {
  const deleted = await db
    .delete(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
    .returning({ id: sessions.id });
  return deleted.length > 0;
}

/** 踢掉这个人的全部会话。管理员重置密码后用它，避免旧密码换来的会话继续可用。 */
export async function deleteSessionsOfUser(userId: string): Promise<number> {
  const deleted = await db
    .delete(sessions)
    .where(eq(sessions.userId, userId))
    .returning({ id: sessions.id });
  return deleted.length;
}

export async function deleteOtherSessions(userId: string, keepSessionId: string): Promise<number> {
  const deleted = await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId)))
    .returning({ id: sessions.id });

  return deleted.length;
}
