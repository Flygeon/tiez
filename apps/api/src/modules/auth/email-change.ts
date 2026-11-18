/**
 * 改邮箱。
 *
 * 与找回密码、验证邮箱不同，这条链路没有复用 auth_tokens：一次改邮箱要同时
 * 记住「新地址」与「是谁在改」，而 auth_tokens 只有 kind 与 userId。硬塞进去
 * 要么多一列，要么把新地址编码进 kind，两种都不如一张自己的表。
 *
 * 令牌与那边一样只存 sha256：库里泄漏一份哈希，等于泄漏一堆已经作废的链接，
 * 而不是一堆还能改邮箱的钥匙。
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { emailChanges, users } from "../../db/schema.ts";
import { conflict, forbidden, unauthorized, validationFailed } from "../../lib/errors.ts";
import { hashPassword, verifyPassword } from "../../lib/password.ts";
import { sendMail } from "../mail/transport.ts";
import { getSettings } from "../settings/service.ts";
import type { EmailChangeInput } from "./schema.ts";
import { deleteSessionsOfUser, findUserById, updatePasswordHash } from "./repo.ts";
import { siteBase } from "./service.ts";

/**
 * 待确认链接的有效期。
 *
 * 与验证邮箱同为 24 小时：改邮箱是「我现在就想换」，隔一天才点已经算慢，
 * 但也不该短到让人在邮箱与设置页之间来回重发。
 */
const EMAIL_CHANGE_TTL_MS = 24 * 60 * 60 * 1000;

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function normalize(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * 这个地址是不是已经被别人占了。
 *
 * NULL 与 deleted 一视同仁：注销的账号如果还留着这行邮箱（有些流程故意保留，
 * 用来防「注销后立刻被抢注」），那这个地址同样不该被第二个人拿去用。
 */
async function assertEmailFree(email: string, exceptUserId?: string): Promise<void> {
  const conditions = [sql`lower(${users.email}) = ${normalize(email)}`];
  if (exceptUserId) conditions.push(ne(users.id, exceptUserId));

  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(...conditions))
    .limit(1);

  if (rows[0]) throw conflict("这个邮箱已经被使用了");
}

export interface PendingEmailChange {
  pendingEmail: string;
}

/**
 * 第一步：提交新邮箱，给新地址发一封确认信。
 *
 * 只有信被点开才真的改 —— 否则任何人只要登录一次，就能把一个不属于自己的
 * 地址写进账号，把这行当成「我拥有它」的证明。
 *
 * 有密码的账号在这里再验一次密码：会话可能是别人浏览器里留着的，而改邮箱
 * 是账号接管的第一步。第三方登录建出来的账号没有密码可验，只能靠「能同时
 * 收到两个邮箱的信」来证明。
 */
export async function requestEmailChange(
  userId: string,
  input: EmailChangeInput,
): Promise<PendingEmailChange> {
  const row = await findUserById(userId);
  if (!row) throw unauthorized("请先登录");

  const email = normalize(input.email);
  if (email === normalize(row.email)) {
    throw validationFailed("这已经是你的当前邮箱", [
      { field: "email", message: "这已经是你的当前邮箱" },
    ]);
  }

  if (row.passwordHash) {
    const ok = input.password ? await verifyPassword(row.passwordHash, input.password) : false;
    if (!ok) {
      throw validationFailed("密码不正确", [{ field: "password", message: "密码不正确" }]);
    }
  }

  await assertEmailFree(email, row.id);

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + EMAIL_CHANGE_TTL_MS);

  /**
   * 先删这个人所有没核销的记录，再插新的。
   *
   * 「一个人同时只有一条待确认」是这张表的隐含契约：留着两条的话，旧链接
   * 在换地址之后仍然能把邮箱改成上一个地址，那不是用户想要的结果。
   */
  await db
    .delete(emailChanges)
    .where(and(eq(emailChanges.userId, userId), isNull(emailChanges.usedAt)));

  await db.insert(emailChanges).values({
    userId,
    newEmail: email,
    tokenHash: hashToken(token),
    expiresAt,
  });

  const settings = await getSettings();
  const link = siteBase(settings.siteUrl) + "/confirm-email?token=" + encodeURIComponent(token);

  await sendMail({
    to: email,
    subject: "确认你的新邮箱",
    text: [
      row.displayName + "，你好：",
      "",
      "点开下面的链接把这个地址设为本站的登录邮箱，24 小时内有效：",
      link,
      "",
      "在链接被点开之前，账号仍然用原来的邮箱登录。",
      "如果你没有申请过改邮箱，忽略这封邮件即可 —— 地址不会变。",
    ].join("\n"),
  });

  return { pendingEmail: email };
}

/**
 * 第二步：核销令牌，把邮箱换成新地址。
 *
 * 核销是一条带条件的 update（没用过且没过期），所以同一个链接第二次点会失败。
 * 换完顺手把这个账号的全部会话踢掉：改邮箱是接管账号的典型路径，旧会话里
 * 可能有一个正是不该再继续用的那个。踢掉之后前端要重新登录，这是可接受的代价。
 */
export async function confirmEmailChange(token: string): Promise<{ email: string }> {
  const claimed = await db
    .update(emailChanges)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(emailChanges.tokenHash, hashToken(token)),
        isNull(emailChanges.usedAt),
        gt(emailChanges.expiresAt, new Date()),
      ),
    )
    .returning({
      userId: emailChanges.userId,
      newEmail: emailChanges.newEmail,
    });

  const pending = claimed[0];
  if (!pending) {
    throw validationFailed("这个链接已经失效，请重新申请", [
      { field: "token", message: "链接已失效" },
    ]);
  }

  // 发信到这 24 小时之间地址可能被别人注册走了：这时候不能直接写，
  // 否则 users.email 的唯一性会以 500 的样子冒出来。
  await assertEmailFree(pending.newEmail, pending.userId);

  await db
    .update(users)
    .set({ email: pending.newEmail, emailVerifiedAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, pending.userId));

  await deleteSessionsOfUser(pending.userId);
  await db.delete(emailChanges).where(eq(emailChanges.userId, pending.userId));

  return { email: pending.newEmail };
}

/** 撤销待确认的改邮箱。没记录也算成功 —— 用户想要的结果（没有待确认）已经成立。 */
export async function cancelEmailChange(userId: string): Promise<void> {
  await db
    .delete(emailChanges)
    .where(and(eq(emailChanges.userId, userId), isNull(emailChanges.usedAt)));
}

/**
 * 给「还没有密码」的账号设一个密码。
 *
 * 只对没有密码的账号开放：已有密码的人走 /api/users/me/password，
 * 那条路径要求先验旧密码。允许这里直接覆盖等于给会话被占的人一个
 * 悄悄换掉密码的后门。
 *
 * 要求邮箱已验证：密码是「能收到信」之外的第二把钥匙，给它设值时
 * 账号的邮箱本身得先被证明过。
 */
export async function setPassword(
  userId: string,
  newPassword: string,
): Promise<{ hasPassword: true }> {
  const row = await findUserById(userId);
  if (!row) throw unauthorized("请先登录");

  if (row.passwordHash) {
    throw conflict("这个账号已经有密码，请用「修改密码」");
  }
  if (!row.emailVerifiedAt) throw forbidden("请先验证邮箱");

  await updatePasswordHash(userId, await hashPassword(newPassword));
  return { hasPassword: true };
}
