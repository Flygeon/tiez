import { clampLimit, decodeCursor, encodeCursor } from "../../lib/cursor.ts";
import { validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import {
  ensureSubscription,
  findSubscription,
  insertNotifications,
  listNotifications,
  listSubscriptions,
  markAllRead,
  markRead,
  setSubscription,
  subscriberIds,
  unreadCount,
  type NotifyKind,
  type SubMode,
} from "./repo.ts";

/**
 * 通知的业务逻辑。
 *
 * 四类事件（spec 6.2 的 notify_kind）：
 *   reply       —— 你发的楼层被直接回复
 *   mention     —— 有人在正文里 @ 了你
 *   thread_post —— 你订阅的主题有了新楼层（tracking / watching）
 *   moderation  —— 治理动作（M4 接上）
 *
 * 去重规则：同一个人在同一层上只会收到一条 reply 和一条 mention，
 * 但 thread_post 只在「既不是 reply 也不是 mention」时才补——
 * 否则被直接回复的人会同时收到两条说同一件事的通知。
 */

export interface NotificationItem {
  id: string;
  kind: NotifyKind;
  isRead: boolean;
  createdAt: string;
  actor: { handle: string; displayName: string; avatarUrl: string | null } | null;
  thread: { id: string; title: string } | null;
  post: { id: string; floor: number } | null;
}

export async function getNotifications(
  user: SessionUser,
  params: { filter?: string; cursor?: string; limit?: string },
): Promise<{ notifications: NotificationItem[]; nextCursor: string | null; unread: number }> {
  const unreadOnly = params.filter === "unread";
  const limit = clampLimit(params.limit);
  let after: { key: string; id: string } | undefined;
  if (params.cursor) after = decodeCursor(params.cursor);

  const { rows, nextCursor } = await listNotifications(user.id, { unreadOnly, after, limit });

  return {
    notifications: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      isRead: row.readAt !== null,
      createdAt: row.createdAt.toISOString(),
      actor: row.actorHandle
        ? {
            handle: row.actorHandle,
            displayName: row.actorDisplayName ?? row.actorHandle,
            avatarUrl: row.actorAvatarUrl,
          }
        : null,
      thread: row.threadId && row.threadTitle ? { id: row.threadId, title: row.threadTitle } : null,
      post: row.postId && row.postFloor !== null ? { id: row.postId, floor: row.postFloor } : null,
    })),
    nextCursor: nextCursor ? encodeCursor(nextCursor) : null,
    unread: await unreadCount(user.id),
  };
}

export async function getUnreadCount(user: SessionUser): Promise<{ unread: number }> {
  return { unread: await unreadCount(user.id) };
}

export async function readNotifications(
  user: SessionUser,
  ids: string[],
): Promise<{ updated: number; unread: number }> {
  const updated = await markRead(user.id, ids);
  return { updated, unread: await unreadCount(user.id) };
}

export async function readAllNotifications(
  user: SessionUser,
): Promise<{ updated: number; unread: number }> {
  const updated = await markAllRead(user.id);
  return { updated, unread: 0 };
}

const SUB_MODES: SubMode[] = ["watching", "tracking", "normal", "muted"];

export async function putSubscription(
  user: SessionUser,
  threadId: string,
  mode: SubMode,
): Promise<{ mode: SubMode }> {
  if (!SUB_MODES.includes(mode)) {
    throw validationFailed("订阅档位只能是 watching / tracking / normal / muted");
  }
  // setSubscription 自己会 upsert：第一次订阅与改档位走同一条路径，
  // 分开写两段代码只会让「我要先查一下有没有订阅过」这种分支扩散出去。
  await setSubscription(user.id, threadId, mode);
  return { mode };
}

export async function getSubscriptions(user: SessionUser): Promise<{
  subscriptions: Array<{ threadId: string; mode: SubMode; title: string; boardSlug: string; lastPostedAt: string }>;
}> {
  const rows = await listSubscriptions(user.id);
  return {
    subscriptions: rows.map((row) => ({
      threadId: row.threadId,
      mode: row.mode,
      title: row.title,
      boardSlug: row.boardSlug,
      lastPostedAt: row.lastPostedAt.toISOString(),
    })),
  };
}

export async function getSubscription(
  user: SessionUser,
  threadId: string,
): Promise<{ mode: SubMode | null }> {
  return { mode: await findSubscription(user.id, threadId) };
}

/**
 * 新楼层落库之后fan out 通知。
 *
 * 调用方（createPost）在事务提交之后调它：通知失败不该回滚一条已经写好的楼层，
 * 「帖子发出去了但通知没到」比「帖子发不出去」轻得多。
 */
export async function fanoutForNewPost(input: {
  threadId: string;
  threadAuthorId: string;
  postId: string;
  actorId: string;
  replyToAuthorId: string | null;
  mentionedUserIds: string[];
}): Promise<void> {
  const rows: Array<{
    userId: string;
    actorId: string | null;
    kind: NotifyKind;
    threadId: string | null;
    postId: string | null;
  }> = [];

  const alreadyNotified = new Set<string>();

  // 1. 被直接回复的人。这是最强的一条：他知道自己在等这个答复。
  if (input.replyToAuthorId && input.replyToAuthorId !== input.actorId) {
    rows.push({
      userId: input.replyToAuthorId,
      actorId: input.actorId,
      kind: "reply",
      threadId: input.threadId,
      postId: input.postId,
    });
    alreadyNotified.add(input.replyToAuthorId);
  }

  // 2. 被提及的人。
  for (const userId of input.mentionedUserIds) {
    if (userId === input.actorId) continue;
    rows.push({
      userId,
      actorId: input.actorId,
      kind: "mention",
      threadId: input.threadId,
      postId: input.postId,
    });
    alreadyNotified.add(userId);
  }

  // 3. 主题作者：如果他不是被回复的人、也没被 @，也该知道有人来了。
  if (input.threadAuthorId !== input.actorId && !alreadyNotified.has(input.threadAuthorId)) {
    rows.push({
      userId: input.threadAuthorId,
      actorId: input.actorId,
      kind: "thread_post",
      threadId: input.threadId,
      postId: input.postId,
    });
    alreadyNotified.add(input.threadAuthorId);
  }

  // 4. 订阅者。已经在前三类里被通知过的人不再重复。
  const subscribers = await subscriberIds(input.threadId, input.actorId);
  for (const userId of subscribers) {
    if (alreadyNotified.has(userId)) continue;
    rows.push({
      userId,
      actorId: input.actorId,
      kind: "thread_post",
      threadId: input.threadId,
      postId: input.postId,
    });
  }

  await insertNotifications(rows);
}

/** 发帖者自动订阅自己参与过的主题（见 repo 里 ensureSubscription 的注释）。 */
export async function subscribeOnParticipate(userId: string, threadId: string): Promise<void> {
  await ensureSubscription(userId, threadId);
}
