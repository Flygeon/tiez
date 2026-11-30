import { and, eq, inArray, isNull, lt, or, sql, desc, type SQL } from "drizzle-orm";
import { publishToUsers } from "../../lib/sse.ts";
import { db } from "../../db/client.ts";
import { notifications, posts, subscriptions, threads, userBlocks, users } from "../../db/schema.ts";
import { pushEnabled, sendPushToUsers } from "../push/service.ts";

/** 通知与订阅数据层；通知只存谁对哪个主题的哪层做了什么，文案由前端拼。 */

export type NotifyKind =
  | "reply"
  | "mention"
  | "thread_post"
  | "badge"
  | "moderation"
  | "reward"
  | "follow"
  | "watched";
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
  threadNumber: number | null;
  /** 触发通知的那一层是第几楼，前端用来显示「第 N 楼」。 */
  postFloor: number | null;
}

/** 收件箱按未读优先、新的在前，由 notifications_inbox_idx 支撑。 */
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
      threadNumber: threads.number,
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

/** 标记已读必须带 userId 条件，且不覆盖已读行原有的 readAt。 */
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

/** 批量写通知；同批内按 (user, kind, post) 去重，数据库层不加唯一约束。 */
export async function insertNotifications(rows: NewNotification[]): Promise<void> {
  if (rows.length === 0) return;

  const seen = new Set<string>();
  const deduped = rows.filter((row) => {
    const key = `${row.userId}|${row.kind}|${row.postId ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // 收件人关掉了这类通知、或屏蔽了触发者，都不发；管理类通知不受偏好影响
  const recipientIds = [...new Set(deduped.map((row) => row.userId))];
  const actorIds = [...new Set(deduped.map((row) => row.actorId).filter((id): id is string => Boolean(id)))];
  const [prefRows, blockRows] = await Promise.all([
    db
      .select({ id: users.id, prefs: users.notifyPrefs })
      .from(users)
      .where(inArray(users.id, recipientIds)),
    actorIds.length > 0
      ? db
          .select({ blockerId: userBlocks.blockerId, blockedId: userBlocks.blockedId })
          .from(userBlocks)
          .where(and(inArray(userBlocks.blockerId, recipientIds), inArray(userBlocks.blockedId, actorIds)))
      : Promise.resolve([]),
  ]);
  const prefsByUser = new Map(prefRows.map((row) => [row.id, row.prefs ?? {}]));
  const blocked = new Set(blockRows.map((row) => `${row.blockerId}|${row.blockedId}`));
  const unique = deduped.filter((row) => {
    if (row.kind === "moderation") return true;
    if (prefsByUser.get(row.userId)?.[row.kind] === false) return false;
    if (row.actorId && blocked.has(`${row.userId}|${row.actorId}`)) return false;
    return true;
  });
  if (unique.length === 0) return;

  await db.insert(notifications).values(unique);
  void pushForNotifications(unique).catch(() => {});

/** 写完通知推「未读总数 + 最新一条」，推送失败不影响已落库的通知。 */
  try {
    const userIds = [...new Set(unique.map((row) => row.userId))];
    // 一条 group by 取齐全部收件人的未读数：热门主题回帖时订阅者可能上百，逐人 count 就是上百次往返
    const counts = await db
      .select({ userId: notifications.userId, count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(inArray(notifications.userId, userIds), isNull(notifications.readAt)))
      .groupBy(notifications.userId);
    const unreadByUser = new Map(counts.map((row) => [row.userId, row.count]));
    for (const userId of userIds) {
      publishToUsers([userId], "notification", { unread: unreadByUser.get(userId) ?? 0 });
    }
  } catch {
    // 实时推送是尽力而为，失败不影响通知落库。
  }
}

const PUSH_LABELS: Record<NotifyKind, string> = {
  reply: "回复了你",
  mention: "提到了你",
  thread_post: "回复了你关注的主题",
  badge: "你获得了新成就",
  moderation: "管理通知",
  reward: "打赏了你",
  follow: "关注了你",
  watched: "发布了新主题",
};

/** 站内通知落库后同步一份浏览器推送；文案在这里拼，因为推送没有前端可依赖 */
async function pushForNotifications(rows: NewNotification[]): Promise<void> {
  if (!pushEnabled()) return;
  const actorIds = [...new Set(rows.map((row) => row.actorId).filter((id): id is string => Boolean(id)))];
  const threadIds = [...new Set(rows.map((row) => row.threadId).filter((id): id is string => Boolean(id)))];
  const [actors, threadRows] = await Promise.all([
    actorIds.length > 0
      ? db
          .select({ id: users.id, name: users.displayName, handle: users.handle })
          .from(users)
          .where(inArray(users.id, actorIds))
      : Promise.resolve([]),
    threadIds.length > 0
      ? db
          .select({ id: threads.id, title: threads.title, number: threads.number })
          .from(threads)
          .where(inArray(threads.id, threadIds))
      : Promise.resolve([]),
  ]);
  const actorById = new Map(actors.map((row) => [row.id, row]));
  const threadById = new Map(threadRows.map((row) => [row.id, row]));
  for (const row of rows) {
    const actor = row.actorId ? actorById.get(row.actorId) : undefined;
    const thread = row.threadId ? threadById.get(row.threadId) : undefined;
    const label = PUSH_LABELS[row.kind];
    await sendPushToUsers([row.userId], {
      title: actor ? `${actor.name} ${label}` : label,
      body: thread?.title ?? "",
      url: thread ? `/t/${thread.number}` : actor ? `/u/${actor.handle}` : "/notifications",
    });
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

/** 参与即订阅，默认 tracking；onConflictDoNothing 不覆盖用户手设的档位。 */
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
