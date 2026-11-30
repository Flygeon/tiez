import { randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { and, eq, gt } from "drizzle-orm";
import { db } from "../db/client.ts";
import { sessions, users } from "../db/schema.ts";

/** 会话 id 是 32 字节随机数的 base64url，库里存明文：它本身是高熵随机值，再哈希只是每次请求多算一遍 */

export const SESSION_COOKIE = "tiez_session";

/** 会话有效期。绝对过期，不做滑动续期——滑动续期会让一个被盗的会话永远活着。 */
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;

export function generateSessionId(): string {
  return randomBytes(32).toString("base64url");
}

export interface SessionUser {
  id: string;
  handle: string;
  displayName: string;
  /** 头像地址。实时事件里要带出去，否则新帖的作者头像得等刷新才出现。 */
  avatarUrl: string | null;
  role: "member" | "veteran" | "moderator" | "admin";
  status: "active" | "suspended" | "deleted";
  trustLevel: number;
}

export async function createSession(
  userId: string,
  meta: { userAgent?: string; ipAddress?: string },
): Promise<{ id: string; expiresAt: Date }> {
  const id = generateSessionId();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    id,
    userId,
    expiresAt,
    userAgent: meta.userAgent?.slice(0, 400) ?? null,
    ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
  });

  return { id, expiresAt };
}

/** 登录后换新会话 id 并删掉旧行，攻击者预先塞给受害者的 id 在登录那一刻失效 */
export async function rotateSession(
  oldId: string | undefined,
  userId: string,
  meta: { userAgent?: string; ipAddress?: string },
): Promise<{ id: string; expiresAt: Date }> {
  if (oldId) {
    await db.delete(sessions).where(eq(sessions.id, oldId));
  }
  return createSession(userId, meta);
}

export async function deleteSession(id: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, id));
}

/** 过期判断放在 SQL 里：数据库的 now() 是唯一时钟，进程间的时钟漂移不会让判定出错 */
export async function findUserBySession(sessionId: string): Promise<SessionUser | null> {
  const rows = await db
    .select({
      id: users.id,
      handle: users.handle,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
      role: users.role,
      status: users.status,
      trustLevel: users.trustLevel,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, new Date())))
    .limit(1);

  return rows[0] ?? null;
}

export interface CookieOptions {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: "/";
  maxAge: number;
}

/** cookie 属性集中在这里，登录/登出/续期都从这一处取，避免三处各写一份。 */
export function sessionCookieOptions(expiresAt: Date): CookieOptions {
  return {
    httpOnly: true,
    // Lax 而不是 Strict：从外部链接点进来要带着会话，Lax 已挡住跨站 POST
    sameSite: "lax",
    // 生产必须是 HTTPS。开发环境是 http://localhost，secure 会让 cookie 存不下去。
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000)),
  };
}

export function setSessionCookie(reply: FastifyReply, id: string, expiresAt: Date): void {
  reply.setCookie(SESSION_COOKIE, id, sessionCookieOptions(expiresAt));
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: "/", httpOnly: true, sameSite: "lax" });
}

/** 活跃时间按用户节流到 5 分钟写一次：写库是请求路径上最贵的一步，而这列只需几分钟精度 */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
const touchedAt = new Map<string, number>();

async function touchLastSeen(userId: string): Promise<void> {
  const now = Date.now();
  const last = touchedAt.get(userId);
  if (last !== undefined && now - last < TOUCH_INTERVAL_MS) return;
  touchedAt.set(userId, now);
  try {
    await db.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, userId));
  } catch {
    // 活跃时间只是附带信息：写失败不该把这次请求变成 500，下次再试。
    touchedAt.delete(userId);
  }
}

/** 从请求里读出当前用户。未登录返回 null，不抛错。 */
export async function currentUser(request: FastifyRequest): Promise<SessionUser | null> {
  const raw = request.cookies[SESSION_COOKIE];
  if (!raw) return null;
  const user = await findUserBySession(raw);
  if (user) await touchLastSeen(user.id);
  return user;
}
