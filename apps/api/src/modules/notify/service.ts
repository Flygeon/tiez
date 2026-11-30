import { eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { boardFollows, follows, tagFollows, tags, threads, users } from "../../db/schema.ts";
import { clampLimit, decodeCursor, encodeCursor } from "../../lib/cursor.ts";
import { validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { mailConfigured, sendMail } from "../mail/transport.ts";
import { getSettings } from "../settings/service.ts";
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

/** 通知业务逻辑：reply/mention/thread_post/moderation 四类，同层去重避免重复通知。 */

export interface NotificationItem {
  id: string;
  kind: NotifyKind;
  isRead: boolean;
  createdAt: string;
  actor: { handle: string; displayName: string; avatarUrl: string | null } | null;
  thread: { id: string; number: number; title: string } | null;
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
      thread: row.threadId && row.threadTitle && row.threadNumber !== null ? { id: row.threadId, number: row.threadNumber, title: row.threadTitle } : null,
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
  // 订阅与改档位都走 setSubscription 的 upsert。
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

/** 新楼层落库后 fan out 通知；调用方须在事务提交后调用，失败不回滚楼层。 */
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

  if (mailConfigured() && rows.length > 0) {
    const emailTargets = rows.filter((item) => item.kind === "reply" || item.kind === "mention");
    if (emailTargets.length > 0) {
      void sendNotificationEmails(emailTargets, input.threadId).catch(() => {});
    }
  }
}

async function sendNotificationEmails(
  targets: Array<{ userId: string; kind: NotifyKind }>,
  threadId: string,
): Promise<void> {
  const userIds = [...new Set(targets.map((t) => t.userId))];
  const [recipients, threadRows, settings] = await Promise.all([
    db
      .select({
        id: users.id,
        email: users.email,
        emailVerifiedAt: users.emailVerifiedAt,
        emailNotify: users.emailNotify,
      })
      .from(users)
      .where(inArray(users.id, userIds)),
    db.select({ title: threads.title }).from(threads).where(inArray(threads.id, [threadId])).limit(1),
    getSettings(),
  ]);
  const threadTitle = threadRows[0]?.title ?? "主题";
  const baseUrl = settings.siteUrl.replace(/\/+$/, "");
  const link = baseUrl ? `${baseUrl}/t/${threadId}` : `/t/${threadId}`;

  for (const recipient of recipients) {
    if (!recipient.email || !recipient.emailVerifiedAt || !recipient.emailNotify) continue;
    const target = targets.find((t) => t.userId === recipient.id);
    const label = target?.kind === "mention" ? "有人在主题中提到了你" : "有人回复了你";
    await sendMail({
      to: recipient.email,
      subject: `[${settings.siteTitle}] ${label}：${threadTitle}`,
      text: `${label}：\n\n主题：${threadTitle}\n查看详情：${link}\n\n可在个人设置中关闭邮件提醒。`,
    });
  }
}

/** 新主题：通知关注了作者、版块或其中任一标签的人，一人只发一条 */
export async function fanoutForNewThread(input: {
  threadId: string;
  postId: string;
  authorId: string;
  boardId: string;
  tagSlugs: string[];
}): Promise<void> {
  const lowered = input.tagSlugs.map((slug) => slug.toLowerCase());
  const [authorFans, boardFans, tagFans] = await Promise.all([
    db.select({ id: follows.followerId }).from(follows).where(eq(follows.followeeId, input.authorId)),
    db.select({ id: boardFollows.userId }).from(boardFollows).where(eq(boardFollows.boardId, input.boardId)),
    lowered.length > 0
      ? db
          .select({ id: tagFollows.userId })
          .from(tagFollows)
          .innerJoin(tags, eq(tags.id, tagFollows.tagId))
          .where(inArray(sql`lower(${tags.slug})`, lowered))
      : Promise.resolve([]),
  ]);
  const ids = new Set([...authorFans, ...boardFans, ...tagFans].map((row) => row.id));
  ids.delete(input.authorId);
  await insertNotifications(
    [...ids].map((userId) => ({
      userId,
      actorId: input.authorId,
      kind: "watched" as const,
      threadId: input.threadId,
      postId: input.postId,
    })),
  );
}

/** 发帖者自动订阅自己参与过的主题（见 repo 里 ensureSubscription 的注释）。 */
export async function subscribeOnParticipate(userId: string, threadId: string): Promise<void> {
  await ensureSubscription(userId, threadId);
}
