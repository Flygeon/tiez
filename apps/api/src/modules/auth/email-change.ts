/** 改邮箱链路用独立的 email_changes 表，验证码只存哈希 */
import { randomInt } from "node:crypto";
import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { emailChanges, users } from "../../db/schema.ts";
import { conflict, forbidden, unauthorized, validationFailed } from "../../lib/errors.ts";
import { hashPassword } from "../../lib/password.ts";
import { mailConfigured, sendMail } from "../mail/transport.ts";
import { EMAIL_CODE_TTL_MS, hashEmailCode } from "../mail/tokens.ts";
import type { EmailChangeInput } from "./schema.ts";
import { findUserById, updatePasswordHash } from "./repo.ts";

function normalize(email: string): string {
  return email.trim().toLowerCase();
}

/** 注销账号保留的邮箱同样不许别人占用，NULL 与 deleted 一视同仁 */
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

/** 只有把发到新地址的验证码输对了才真的改；没有密码校验 —— 收得到信就是证明 */
export async function requestEmailChange(
  userId: string,
  input: EmailChangeInput,
): Promise<PendingEmailChange> {
  const row = await findUserById(userId);
  if (!row) throw unauthorized("请先登录");

  const email = normalize(input.email);
  if (row.email && email === normalize(row.email)) {
    throw validationFailed("这已经是你的当前邮箱", [
      { field: "email", message: "这已经是你的当前邮箱" },
    ]);
  }

  await assertEmailFree(email, row.id);

  // 没有发信通道时这封验证码发不出去，写待确认记录只会把账号卡在「已提交、永不生效」。
  if (!mailConfigured()) {
    throw conflict("本站还没有配置发信服务，暂时改不了邮箱");
  }

  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  const expiresAt = new Date(Date.now() + EMAIL_CODE_TTL_MS);

  /** 先删掉本人所有未核销记录再插新的：一人同时只能有一条待确认 */
  await db
    .delete(emailChanges)
    .where(and(eq(emailChanges.userId, userId), isNull(emailChanges.usedAt)));

  await db.insert(emailChanges).values({
    userId,
    newEmail: email,
    tokenHash: hashEmailCode(userId, code),
    expiresAt,
  });

  const sent = await sendMail({
    to: email,
    subject: "确认你的新邮箱",
    text: [
      row.displayName + "，你好：",
      "",
      "把下面的验证码填回本站设置页，就能把这个地址设为登录邮箱，10 分钟内有效：",
      "",
      code,
      "",
      "在验证码被用掉之前，账号仍然用原来的邮箱登录。",
      "如果你没有申请过改邮箱，忽略这封邮件即可 —— 地址不会变。",
    ].join("\n"),
  });

  if (!sent) throw conflict("验证码没能发出去，请检查发信设置");

  return { pendingEmail: email };
}

/** 核销是带条件的 update，同一个验证码只能成功一次；输对即换绑并标为已验证 */
export async function confirmEmailChange(userId: string, code: string): Promise<{ email: string }> {
  const claimed = await db
    .update(emailChanges)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(emailChanges.userId, userId),
        eq(emailChanges.tokenHash, hashEmailCode(userId, code)),
        isNull(emailChanges.usedAt),
        gt(emailChanges.expiresAt, new Date()),
      ),
    )
    .returning({ newEmail: emailChanges.newEmail });

  const pending = claimed[0];
  if (!pending) {
    throw validationFailed("验证码不对或已经过期，请重新发送", [
      { field: "code", message: "验证码无效" },
    ]);
  }

  // 发信到这 10 分钟之间地址可能被别人注册，不检查会以 500 冒出来
  await assertEmailFree(pending.newEmail, userId);

  await db
    .update(users)
    .set({ email: pending.newEmail, emailVerifiedAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, userId));

  await db.delete(emailChanges).where(eq(emailChanges.userId, userId));

  return { email: pending.newEmail };
}

/** 撤销待确认的改邮箱。没记录也算成功 —— 用户想要的结果（没有待确认）已经成立。 */
export async function cancelEmailChange(userId: string): Promise<void> {
  await db
    .delete(emailChanges)
    .where(and(eq(emailChanges.userId, userId), isNull(emailChanges.usedAt)));
}

/** 只给没有密码的账号用，且要求邮箱已验证；已有密码走需验旧密码的改密接口 */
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
