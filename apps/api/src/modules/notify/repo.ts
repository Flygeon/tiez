import { and, eq, inArray, isNull, lt, or, sql, desc, type SQL } from "drizzle-orm";
import { publishToUsers } from "../../lib/sse.ts";
import { db } from "../../db/client.ts";
import { notifications, posts, subscriptions, threads, users } from "../../db/schema.ts";

/**
 * 通知与订阅的数据层。
 *
 * 通知不存文案，只存「谁对哪个主题的哪一层做了什么」——
 * 文案在前端拼，因为同一件事对不同收件人的措辞不同
 * （「你被回复了」vs「有人回复了林知远」），存进库的那一份必然只对一种视角成立。
 */

export type NotifyKind = "reply" | "mention" | "thread_post" | "badge" | "moderation" | "reward";
export type SubMode = "watching" | "tracking" | "normal" | "muted";

export interface NotificationRow {
  id: string;
  kind: NotifyKind;
  threadId: string | null;
  postId: string | null;
  readAt: Date | null;
  createdAt: Date;
  actorHandle: string | null;
  actorDisplayName: string | null;
  actorAvatarUrl: string | null;
  threadTitle: string | null;
  /** 触发通知的那一层是第几楼，前端用来显示「第 N 楼」。 */
  postFloor: number | null;
}

/**
 * 收件箱。
 *
 * 未读优先、新的在前 —— 这个顺序由 notifications_inbox_idx 支撑，
 * 换成「先按时间」再在应用层排未读会退化成全表扫描。
 */
export async function listNotifications(
  userId: string,
  options: { unreadOnly?: boolean; after?: { key: string; id: string }; limit: number },
): Promise<{ rows: NotificationRow[]; nextCursor: { key: string; id: string } | null }> {
  const conditions: SQL[] = [eq(notifications.userId, userId)];

  if (options.unreadOnly) {
    conditions.push(isNull(notifications.readAt));
  }

  if (options.after) {
    const cursorTime = new Date(options.after.key);
    const tieBreak = and(eq(notifications.createdAt, cursorTime), lt(notifications.id, options.after.id));
    // and() 的返回类型是 SQL | undefined（它容忍空参数列表），这里参数非空所以一定有值。
    conditions.push(or(lt(notifications.createdAt, cursorTime), tieBreak)!);
  }

  const rows = await db
    .select({
      id: notifications.id,
      kind: notifications.kind,
      threadId: notifications.threadId,
      postId: notifications.postId,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
      actorHandle: users.handle,
      actorDisplayName: users.displayName,
      actorAvatarUrl: users.avatarUrl,
      threadTitle: threads.title,
      postFloor: posts.floor,
    })
    .from(notifications)
    .leftJoin(users, eq(notifications.actorId, users.id))
    .leftJoin(threads, eq(notifications.threadId, threads.id))
    .leftJoin(posts, eq(notifications.postId, posts.id))
    .where(and(...conditions))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(options.limit + 1);

  const hasMore = rows.length > options.limit;
  const page = hasMore ? rows.slice(0, options.limit) : rows;
  const last = page[page.length - 1];

  return {
    rows: page,
    nextCursor: hasMore && last ? { key: last.createdAt.toISOString(), id: last.id } : null,
  };
}

export async function unreadCount(userId: string): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return rows[0]?.count ?? 0;
}

/**
 * 标记已读。
 *
 * 带上 userId 条件是必须的：ids 来自客户端，不加这个条件就等于
 * 任何登录用户都能把别人的通知标成已读。
 * 已经读过的行不更新 readAt —— 已读时刻应该保留第一次读的时间。
 */
export async function markRead(userId: string, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const updated = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.userId, userId),
        inArray(notifications.id, ids),
        isNull(notifications.readAt),
      ),
    )
    .returning({ id: notifications.id });
  return updated.length;
}

export async function markAllRead(userId: string): Promise<number> {
  const updated = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
    .returning({ id: notifications.id });
  return updated.length;
}

export interface NewNotification {
  userId: string;
  actorId: string | null;
  kind: NotifyKind;
  threadId: string | null;
  postId: string | null;
}

/**
 * 批量写通知，同一批里重复的收件人只留一条。
 *
 * 不在数据库层做唯一约束：同一个人对同一层的「被回复」和「被提及」
 * 是两条不同的事件，都该出现。批内去重只针对 (user, kind, post) 完全相同的重复，
 * 那通常是「既是主题作者又在订阅列表里」这类身份重叠造成的。
 */
export async function insertNotifications(rows: NewNotification[]): Promise<void> {
  if (rows.length === 0) return;

  const seen = new Set<string>();
  const unique = rows.filter((row) => {
    const key = `${row.userId}|${row.kind}|${row.postId ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  await db.insert(notifications).values(unique);

  /**
   * 写完之后立刻推一条实时事件。
   *
   * 推的是「未读总数 + 最新一条」，不是完整列表：前端拿到未读数就能更新角标，
   * 而列表要不要重取由它自己决定（在收件箱页就失效缓存重新拉）。
   * 推全量列表会让每次通知都携带几十条数据，而大部分收件人此刻不在看收件箱。
   *
   * 推送失败不影响通知本身：通知已经在库里，前端轮询兜底仍能看到。
   */
  try {
    const userIds = [...new Set(unique.map((row) => row.userId))];
    for (const userId of userIds) {
      const rows = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
      publishToUsers([userId], "notification", { unread: rows[0]?.count ?? 0 });
    }
  } catch {
    // 实时推送是尽力而为，失败不影响通知落库。
  }
}

/** 订阅这个主题的人，排除掉触发者自己（不该因为自己发帖收到通知）。 */
export async function subscriberIds(threadId: string, excludeUserId: string | null): Promise<string[]> {
  const rows = await db
    .select({ userId: subscriptions.userId })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.threadId, threadId),
        inArray(subscriptions.mode, ["tracking", "watching"]),
      ),
    );

  return rows.map((row) => row.userId).filter((id) => id !== excludeUserId);
}

/**
 * 参与即订阅。
 *
 * 用 tracking 而不是 normal：一个刚在这条主题里说过话的人，
 * 默认想知道的正是「后面还有谁说了什么」。normal 会让他在下一次回来时
 * 发现整条讨论已经走远了，却没收到任何提醒。
 *
 * onConflictDoNothing 而不是 upsert：用户显式设过 muted / watching 时，
 * 一条新回复不该把他手动调过的档位改回去。
 */
export async function ensureSubscription(userId: string, threadId: string): Promise<void> {
  await db
    .insert(subscriptions)
    .values({ userId, threadId, mode: "tracking" })
    .onConflictDoNothing();
}

export async function setSubscription(
  userId: string,
  threadId: string,
  mode: SubMode,
): Promise<void> {
  await db
    .insert(subscriptions)
    .values({ userId, threadId, mode })
    .onConflictDoUpdate({
      target: [subscriptions.userId, subscriptions.threadId],
      set: { mode },
    });
}

export interface SubscriptionRow {
  threadId: string;
  mode: SubMode;
  title: string;
  boardSlug: string;
  lastPostedAt: Date;
}

export async function listSubscriptions(userId: string): Promise<SubscriptionRow[]> {
  const rows = await db
    .select({
      threadId: subscriptions.threadId,
      mode: subscriptions.mode,
      title: threads.title,
      boardSlug: sql<string>`(select slug from boards where boards.id = ${threads.boardId})`,
      lastPostedAt: threads.lastPostedAt,
    })
    .from(subscriptions)
    .innerJoin(threads, eq(subscriptions.threadId, threads.id))
    .where(
      and(
        eq(subscriptions.userId, userId),
        sql`${threads.status} <> 'archived'`,
      ),
    )
    .orderBy(desc(threads.lastPostedAt))
    .limit(50);

  return rows;
}

export async function findSubscription(
  userId: string,
  threadId: string,
): Promise<SubMode | null> {
  const rows = await db
    .select({ mode: subscriptions.mode })
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, userId), eq(subscriptions.threadId, threadId)))
    .limit(1);
  return rows[0]?.mode ?? null;
}

/** 按 handle 找用户 id，用于 @提及。大小写不敏感。 */
export async function findUserIdsByHandles(
  handles: string[],
): Promise<Array<{ id: string; handle: string }>> {
  if (handles.length === 0) return [];
  const lowered = handles.map((handle) => handle.toLowerCase());
  return db
    .select({ id: users.id, handle: users.handle })
    .from(users)
    .where(sql`lower(${users.handle}) in (${sql.join(lowered.map((h) => sql`${h}`), sql`, `)})`);
}
