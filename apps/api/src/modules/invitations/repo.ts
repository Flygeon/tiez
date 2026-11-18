import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { invitationCodes, invitationRedemptions, users } from "../../db/schema.ts";

/**
 * 邀请码的数据层。
 *
 * 核销（consume）是全文件里最要紧的一条：它是**一条带条件的 update**，
 * 不是「先 select 判次数、再 update 加一」。
 * 后者在两个人同时注册时会双双通过检查，把 1 次用成 2 次 ——
 * 邀请码是准入凭证，超发一次就是一个人混进来了。
 */

export interface InvitationRow {
  id: string;
  code: string;
  note: string | null;
  createdBy: string | null;
  createdByHandle: string | null;
  createdAt: Date;
  maxUses: number;
  usedCount: number;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

/**
 * 占用一次邀请码。返回码的 id；不可用（不存在 / 已作废 / 过期 / 用完）返回 null。
 *
 * 四种不可用合成一个 null：给用户的话术必须一致，
 * 否则「这张码存在但过期了」本身就是一条可探测的信息。
 */
export async function consumeInvitation(code: string): Promise<string | null> {
  const rows = await db
    .update(invitationCodes)
    .set({ usedCount: sql`${invitationCodes.usedCount} + 1` })
    .where(
      and(
        eq(invitationCodes.code, code),
        isNull(invitationCodes.revokedAt),
        or(isNull(invitationCodes.expiresAt), gt(invitationCodes.expiresAt, new Date())),
        or(
          eq(invitationCodes.maxUses, 0),
          sql`${invitationCodes.usedCount} < ${invitationCodes.maxUses}`,
        ),
      ),
    )
    .returning({ id: invitationCodes.id });

  return rows[0]?.id ?? null;
}

/**
 * 退回一次占用。
 *
 * 只在「码已经占上了，但建号失败」时调用（重复用户名撞车、写库报错）。
 * 不退的话，一次失败的注册会白吃一个名额；用户重试还会再吃一个。
 */
export async function releaseInvitation(codeId: string): Promise<void> {
  await db
    .update(invitationCodes)
    .set({ usedCount: sql`greatest(${invitationCodes.usedCount} - 1, 0)` })
    .where(eq(invitationCodes.id, codeId));
}

/** 记下「谁用这张码进来的」。重复插入直接忽略（同一个人不可能注册两次）。 */
export async function recordRedemption(codeId: string, userId: string): Promise<void> {
  await db.insert(invitationRedemptions).values({ codeId, userId }).onConflictDoNothing();
}

export async function listInvitations(): Promise<InvitationRow[]> {
  const rows = await db
    .select({
      id: invitationCodes.id,
      code: invitationCodes.code,
      note: invitationCodes.note,
      createdBy: invitationCodes.createdBy,
      createdByHandle: users.handle,
      createdAt: invitationCodes.createdAt,
      maxUses: invitationCodes.maxUses,
      usedCount: invitationCodes.usedCount,
      expiresAt: invitationCodes.expiresAt,
      revokedAt: invitationCodes.revokedAt,
    })
    .from(invitationCodes)
    .leftJoin(users, eq(users.id, invitationCodes.createdBy))
    .orderBy(desc(invitationCodes.createdAt))
    .limit(200);

  return rows;
}

export async function findInvitationById(id: string): Promise<InvitationRow | null> {
  const rows = await db
    .select({
      id: invitationCodes.id,
      code: invitationCodes.code,
      note: invitationCodes.note,
      createdBy: invitationCodes.createdBy,
      createdByHandle: users.handle,
      createdAt: invitationCodes.createdAt,
      maxUses: invitationCodes.maxUses,
      usedCount: invitationCodes.usedCount,
      expiresAt: invitationCodes.expiresAt,
      revokedAt: invitationCodes.revokedAt,
    })
    .from(invitationCodes)
    .leftJoin(users, eq(users.id, invitationCodes.createdBy))
    .where(eq(invitationCodes.id, id))
    .limit(1);

  return rows[0] ?? null;
}

export async function insertInvitation(input: {
  code: string;
  note: string | null;
  createdBy: string;
  /** 列表路径靠 left join 取 handle；创建路径不 join，由调用方把已知的 handle 带进来。 */
  createdByHandle: string | null;
  maxUses: number;
  expiresAt: Date | null;
}): Promise<InvitationRow> {
  const { createdByHandle, ...values } = input;
  const rows = await db.insert(invitationCodes).values(values).returning();
  const row = rows[0];
  if (!row) throw new Error("邀请码写入失败");

  return { ...row, createdByHandle };
}

/** 作废。已作废的再作废返回 false（幂等由调用方转成「已经作废过」）。 */
export async function revokeInvitation(id: string): Promise<boolean> {
  const rows = await db
    .update(invitationCodes)
    .set({ revokedAt: new Date() })
    .where(and(eq(invitationCodes.id, id), isNull(invitationCodes.revokedAt)))
    .returning({ id: invitationCodes.id });

  return rows.length > 0;
}
