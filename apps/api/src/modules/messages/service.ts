import { and, eq } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { directMessages } from "../../db/schema.ts";
import { publishToUsers } from "../../lib/sse.ts";
import { forbidden, notFound, validationFailed } from "../../lib/errors.ts";
import { getTrustLevelLimits } from "../user/trust.ts";
import type { SessionUser } from "../../lib/session.ts";
import {
  blockUser,
  findUserByHandleAnyStatus,
  insertMessage,
  isBlockedEitherWay,
  listBlockedUsers,
  listConversations,
  listMessages,
  markConversationRead,
  unblockUser,
  unreadMessageCount,
} from "./repo.ts";

/** 私信业务逻辑：不能给自己发，屏蔽双向生效，打开对话即已读。 */

const MESSAGE_MAX_LENGTH = 2000;
const MESSAGE_PAGE_LIMIT = 100;

export interface ConversationItem {
  peer: { handle: string; displayName: string };
  lastMessage: { body: string; createdAt: string; mine: boolean };
  unread: number;
}

export interface MessageItem {
  id: string;
  body: string;
  mine: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface BlockedUserItem {
  id: string;
  handle: string;
  displayName: string;
  createdAt: string;
}

export async function getConversations(user: SessionUser): Promise<{ conversations: ConversationItem[] }> {
  const rows = await listConversations(user.id);
  return {
    conversations: rows.map((row) => ({
      peer: { handle: row.handle, displayName: row.displayName },
      lastMessage: { body: row.lastBody, createdAt: row.lastAt.toISOString(), mine: row.lastMine },
      unread: row.unread,
    })),
  };
}

/** 找人；已注销账号与不存在同一回答，避免泄露该号曾存在。 */
async function findPeer(handle: string) {
  const peer = await findUserByHandleAnyStatus(handle);
  if (!peer || peer.status === "deleted") throw notFound("成员不存在");
  return peer;
}

export async function getConversation(
  user: SessionUser,
  handle: string,
): Promise<{
  peer: { handle: string; displayName: string };
  messages: MessageItem[];
  canSend: boolean;
}> {
  const peer = await findPeer(handle);
  const messages = await listMessages(user.id, peer.id, MESSAGE_PAGE_LIMIT);
  await markConversationRead(user.id, peer.id);

  return {
    peer: { handle: peer.handle, displayName: peer.displayName },
    messages: messages.map((row) => ({
      id: row.id,
      body: row.body,
      mine: row.mine,
      readAt: row.readAt ? row.readAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    })),
    canSend: !(await isBlockedEitherWay(user.id, peer.id)),
  };
}

export async function sendMessage(
  user: SessionUser,
  handle: string,
  body: string,
): Promise<{ id: string; createdAt: string }> {
  const text = body.trim();
  if (text.length === 0) throw validationFailed("私信不能是空的", [{ field: "body", message: "写点什么再发" }]);
  if (text.length > MESSAGE_MAX_LENGTH) {
    throw validationFailed("私信最多 " + MESSAGE_MAX_LENGTH + " 个字符", [
      { field: "body", message: "太长了" },
    ]);
  }

  const peer = await findPeer(handle);
  if (peer.id === user.id) throw validationFailed("不能给自己发私信");
  if (await isBlockedEitherWay(user.id, peer.id)) {
    // 两个方向同一句话：说清「谁屏蔽了谁」等于把屏蔽这件事告诉被屏蔽的人。
    throw forbidden("你们之间暂时无法发送私信");
  }

  const limits = await getTrustLevelLimits(user.trustLevel);
  if (limits.dmMode === "reply_only") {
    const incoming = await db
      .select({ id: directMessages.id })
      .from(directMessages)
      .where(and(eq(directMessages.senderId, peer.id), eq(directMessages.recipientId, user.id)))
      .limit(1);
    if (incoming.length === 0) {
      throw forbidden("当前信任等级仅支持回复已给你发过私信的成员");
    }
  }

  const row = await insertMessage({ senderId: user.id, recipientId: peer.id, body: text });
  try {
    publishToUsers([peer.id], "message", { fromHandle: user.handle });
  } catch {
    // 实时推送失败不影响私信落库
  }
  return { id: row.id, createdAt: row.createdAt.toISOString() };
}

export async function getUnreadMessages(user: SessionUser): Promise<{ unread: number }> {
  return { unread: await unreadMessageCount(user.id) };
}

export async function getBlocks(user: SessionUser): Promise<{ blocks: BlockedUserItem[] }> {
  const rows = await listBlockedUsers(user.id);
  return {
    blocks: rows.map((row) => ({
      id: row.id,
      handle: row.handle,
      displayName: row.displayName,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

export async function blockPeer(user: SessionUser, handle: string): Promise<{ blocked: true }> {
  const peer = await findPeer(handle);
  if (peer.id === user.id) throw validationFailed("不能屏蔽自己");
  await blockUser(user.id, peer.id);
  return { blocked: true };
}

export async function unblockPeer(user: SessionUser, handle: string): Promise<{ blocked: false }> {
  const peer = await findPeer(handle);
  await unblockUser(user.id, peer.id);
  return { blocked: false };
}