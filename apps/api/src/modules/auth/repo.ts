import { and, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { sessions, users } from "../../db/schema.ts";

/** 账号数据访问：只做按条件取一行或写一行，不含业务判断 */

export interface UserCredentialRow {
  id: string;
  handle: string;
  displayName: string;
  /** null = 还没绑定邮箱（管理员建号、OAuth 账号）。 */
  email: string | null;
  /** null = 走 OAuth 建出来、从没设过密码的账号。 */
  passwordHash: string | null;
  role: "member" | "veteran" | "moderator" | "admin";
  status: "active" | "suspended" | "deleted";
  trustLevel: number;
  bio: string | null;
  avatarUrl: string | null;
  emailVerifiedAt: Date | null;
  emailNotify: boolean;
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
  emailNotify: users.emailNotify,
};

/** 两条路都走 lower() 比较，唯一索引建在 lower(handle) 上，等值比较才用得上索引 */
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

/** 找回密码用；查不到也要装作查到了，见 auth/service.ts */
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
  email: string | null;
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
  patch: { displayName?: string; bio?: string; handle?: string; avatarUrl?: string | null; emailNotify?: boolean },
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

/** 改密码后踢掉其它会话，keepSessionId 是当前会话，不能把用户自己也踢下线 */
/** 列出仍然有效的会话，过期行不返回 */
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

/** 条件里必须带 user_id，否则知道别人会话 id 就能把对方踢下线 */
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
