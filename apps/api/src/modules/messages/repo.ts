import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { directMessages, userBlocks, users } from "../../db/schema.ts";

/**
 * 私信与屏蔽的数据层。
 *
 * 没有会话表：会话只是一条查询（每个对端取最后一条消息），
 * 存下来就要在每次发信时同步它的「最后一条指向哪」，而多出来的一致性问题
 * 换不来任何查询收益 —— 这条查询走 direct_messages 的两张索引。
 */

export interface ConversationRow {
  peerId: string;
  handle: string;
  displayName: string;
  lastBody: string;
  lastAt: Date;
  lastMine: boolean;
  unread: number;
}

export interface MessageRow {
  id: string;
  body: string;
  mine: boolean;
  readAt: Date | null;
  createdAt: Date;
}

/**
 * 会话列表。
 *
 * 先用 distinct on 取每个对端的最后一条，再单独统计未读 ——
 * 两件事合成一条 SQL 会让「未读」必须按对端分组两次，反而更难读。
 * 对端用一个表达式折叠：我发出的看收件人，别人发来的看发件人。
 */
export async function listConversations(userId: string): Promise<ConversationRow[]> {
  // distinct on 只能写成原生 SQL：drizzle 的 PG 构造器只支持普通 distinct。
  // 这里必须按「对端」去重并取每个对端的最新一条，普通 distinct 做不到。
  const lastResult = await db.execute(sql`
    with mine as (
      select id, sender_id, recipient_id, body, created_at,
        case when sender_id = ${userId} then recipient_id else sender_id end as peer_id
      from direct_messages
      where sender_id = ${userId} or recipient_id = ${userId}
    )
    select distinct on (peer_id) peer_id, body, created_at, sender_id
    from mine
    order by peer_id, created_at desc
  `);
  const lastRows = lastResult.rows as Array<{
    peer_id: string;
    body: string;
    created_at: Date;
    sender_id: string;
  }>;

  if (lastRows.length === 0) return [];

  const unreadRows = await db
    .select({
      peerId: directMessages.senderId,
      unread: sql<number>`count(*)::int`,
    })
    .from(directMessages)
    .where(and(eq(directMessages.recipientId, userId), isNull(directMessages.readAt)))
    .groupBy(directMessages.senderId);
  const unreadByPeer = new Map(unreadRows.map((row) => [row.peerId, row.unread]));

  const peerRows = await db
    .select({ id: users.id, handle: users.handle, displayName: users.displayName })
    .from(users)
    .where(inArray(users.id, lastRows.map((row) => row.peer_id)));
  const peerById = new Map(peerRows.map((row) => [row.id, row]));

  return lastRows
    .map((row) => {
      const peer = peerById.get(row.peer_id);
      if (!peer) return null;
      return {
        peerId: peer.id,
        handle: peer.handle,
        displayName: peer.displayName,
        lastBody: row.body,
        // 原生 SQL 出来的 timestamptz 是字符串（drizzle 的 execute 不做行映射），
        // 这里统一转成 Date，服务层只按 Date 处理。
        lastAt: new Date(row.created_at),
        lastMine: row.sender_id === userId,
        unread: unreadByPeer.get(row.peer_id) ?? 0,
      };
    })
    .filter((row): row is ConversationRow => row !== null)
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
}

/**
 * 一对一的私信记录，按时间正序返回。
 *
 * 取最近 limit 条再翻转：私信是对话，先从最新往上翻是对的；
 * 直接 asc + limit 会把最早的一百条拿来当「最近」显示。
 */
export async function listMessages(
  userId: string,
  peerId: string,
  limit: number,
): Promise<MessageRow[]> {
  const rows = await db
    .select({
      id: directMessages.id,
      body: directMessages.body,
      senderId: directMessages.senderId,
      readAt: directMessages.readAt,
      createdAt: directMessages.createdAt,
    })
    .from(directMessages)
    .where(
      or(
        and(eq(directMessages.senderId, userId), eq(directMessages.recipientId, peerId)),
        and(eq(directMessages.senderId, peerId), eq(directMessages.recipientId, userId)),
      ),
    )
    .orderBy(desc(directMessages.createdAt))
    .limit(limit);

  return rows.reverse().map((row) => ({
    id: row.id,
    body: row.body,
    mine: row.senderId === userId,
    readAt: row.readAt,
    createdAt: row.createdAt,
  }));
}

/** 打开一轮对话时把对方发来的未读全部标记已读，返回被标记的条数。 */
export async function markConversationRead(userId: string, peerId: string): Promise<number> {
  const rows = await db
    .update(directMessages)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(directMessages.recipientId, userId),
        eq(directMessages.senderId, peerId),
        isNull(directMessages.readAt),
      ),
    )
    .returning({ id: directMessages.id });
  return rows.length;
}

export async function insertMessage(input: {
  senderId: string;
  recipientId: string;
  body: string;
}): Promise<{ id: string; createdAt: Date }> {
  const [row] = await db
    .insert(directMessages)
    .values(input)
    .returning({ id: directMessages.id, createdAt: directMessages.createdAt });
  return row;
}

export async function unreadMessageCount(userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(directMessages)
    .where(and(eq(directMessages.recipientId, userId), isNull(directMessages.readAt)));
  return row?.count ?? 0;
}

/** 两个方向任意一条都算「屏蔽中」：我不是只拦别人的话，也不再往他那儿发。 */
export async function isBlockedEitherWay(a: string, b: string): Promise<boolean> {
  const [row] = await db
    .select({ blockerId: userBlocks.blockerId })
    .from(userBlocks)
    .where(
      or(
        and(eq(userBlocks.blockerId, a), eq(userBlocks.blockedId, b)),
        and(eq(userBlocks.blockerId, b), eq(userBlocks.blockedId, a)),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function blockUser(blockerId: string, blockedId: string): Promise<void> {
  await db.insert(userBlocks).values({ blockerId, blockedId }).onConflictDoNothing();
}

export async function unblockUser(blockerId: string, blockedId: string): Promise<void> {
  await db
    .delete(userBlocks)
    .where(and(eq(userBlocks.blockerId, blockerId), eq(userBlocks.blockedId, blockedId)));
}

export interface BlockRow {
  id: string;
  handle: string;
  displayName: string;
  createdAt: Date;
}

export async function listBlockedUsers(blockerId: string): Promise<BlockRow[]> {
  return db
    .select({
      id: users.id,
      handle: users.handle,
      displayName: users.displayName,
      createdAt: userBlocks.createdAt,
    })
    .from(userBlocks)
    .innerJoin(users, eq(users.id, userBlocks.blockedId))
    .where(eq(userBlocks.blockerId, blockerId))
    .orderBy(desc(userBlocks.createdAt));
}

export async function findUserByHandleAnyStatus(handle: string) {
  const [row] = await db
    .select({
      id: users.id,
      handle: users.handle,
      displayName: users.displayName,
      status: users.status,
    })
    .from(users)
    .where(sql`lower(${users.handle}) = lower(${handle})`)
    .limit(1);
  return row ?? null;
}