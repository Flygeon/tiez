import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import type { FollowListResponse, FollowTopicsResponse } from "@tiez/shared";
import { db } from "../../db/client.ts";
import {
  boardFollows,
  boards,
  follows,
  notifications,
  tagFollows,
  tags,
  users,
} from "../../db/schema.ts";
import { notFound, validationFailed } from "../../lib/errors.ts";
import { requireUser } from "../auth/routes.ts";
import { insertNotifications } from "../notify/repo.ts";

/** 关注成员：关注/取消关注、粉丝与关注列表；被关注时给对方发一条 follow 通知 */

/** 列表只取最近 100 人，与收藏列表同一上限；关注数精确值在资料接口里 */
const LIST_LIMIT = 100;

async function findActiveUserId(handle: string): Promise<string> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(sql`lower(${users.handle}) = lower(${handle})`, ne(users.status, "deleted")))
    .limit(1);
  const id = rows[0]?.id;
  if (!id) throw notFound("成员不存在");
  return id;
}

async function findBoardId(slug: string): Promise<string> {
  const rows = await db
    .select({ id: boards.id })
    .from(boards)
    .where(sql`lower(${boards.slug}) = lower(${slug})`)
    .limit(1);
  const id = rows[0]?.id;
  if (!id) throw notFound("版块不存在");
  return id;
}

async function findTagId(slug: string): Promise<string> {
  const rows = await db
    .select({ id: tags.id })
    .from(tags)
    .where(sql`lower(${tags.slug}) = lower(${slug})`)
    .limit(1);
  const id = rows[0]?.id;
  if (!id) throw notFound("标签不存在");
  return id;
}

export async function followCounts(userId: string): Promise<{ followers: number; following: number }> {
  const [[followerRow], [followingRow]] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(follows)
      .where(eq(follows.followeeId, userId)),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(follows)
      .where(eq(follows.followerId, userId)),
  ]);
  return { followers: followerRow?.count ?? 0, following: followingRow?.count ?? 0 };
}

export async function isFollowing(followerId: string, followeeId: string): Promise<boolean> {
  const rows = await db
    .select({ id: follows.followeeId })
    .from(follows)
    .where(and(eq(follows.followerId, followerId), eq(follows.followeeId, followeeId)))
    .limit(1);
  return rows.length > 0;
}

async function listFollowUsers(userId: string, direction: "followers" | "following") {
  // followers：别人 → 我，列出 follower；following：我 → 别人，列出 followee
  const matchColumn = direction === "followers" ? follows.followeeId : follows.followerId;
  const otherColumn = direction === "followers" ? follows.followerId : follows.followeeId;
  const rows = await db
    .select({
      handle: users.handle,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
      followedAt: follows.createdAt,
    })
    .from(follows)
    .innerJoin(users, eq(users.id, otherColumn))
    .where(and(eq(matchColumn, userId), ne(users.status, "deleted")))
    .orderBy(desc(follows.createdAt))
    .limit(LIST_LIMIT);
  return rows.map((row) => ({
    handle: row.handle,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
    followedAt: row.followedAt.toISOString(),
  }));
}

export async function followRoutes(app: FastifyInstance): Promise<void> {
  app.put<{ Params: { handle: string } }>("/api/users/:handle/follow", async (request, reply) => {
    const user = await requireUser(request);
    const targetId = await findActiveUserId(request.params.handle);
    if (targetId === user.id) throw validationFailed("不能关注自己");

    const inserted = await db
      .insert(follows)
      .values({ followerId: user.id, followeeId: targetId })
      .onConflictDoNothing()
      .returning({ id: follows.followeeId });

    if (inserted.length > 0) {
      // 取关再关注不重复打扰：对方还有一条没读的同人关注通知就不再发
      const pending = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, targetId),
            eq(notifications.actorId, user.id),
            eq(notifications.kind, "follow"),
            isNull(notifications.readAt),
          ),
        )
        .limit(1);
      if (pending.length === 0) {
        await insertNotifications([
          { userId: targetId, actorId: user.id, kind: "follow", threadId: null, postId: null },
        ]);
      }
    }
    return reply.status(204).send();
  });

  app.delete<{ Params: { handle: string } }>("/api/users/:handle/follow", async (request, reply) => {
    const user = await requireUser(request);
    const targetId = await findActiveUserId(request.params.handle);
    await db
      .delete(follows)
      .where(and(eq(follows.followerId, user.id), eq(follows.followeeId, targetId)));
    return reply.status(204).send();
  });

  /** 关注的版块与标签：新主题发出时收到 watched 通知 */
  app.get("/api/follows/topics", async (request) => {
    const user = await requireUser(request);
    const [boardRows, tagRows] = await Promise.all([
      db
        .select({ slug: boards.slug, name: boards.name })
        .from(boardFollows)
        .innerJoin(boards, eq(boards.id, boardFollows.boardId))
        .where(eq(boardFollows.userId, user.id))
        .orderBy(asc(boards.name)),
      db
        .select({ slug: tags.slug, name: tags.name })
        .from(tagFollows)
        .innerJoin(tags, eq(tags.id, tagFollows.tagId))
        .where(eq(tagFollows.userId, user.id))
        .orderBy(asc(tags.name)),
    ]);
    return { boards: boardRows, tags: tagRows } satisfies FollowTopicsResponse;
  });

  app.put<{ Params: { slug: string } }>("/api/boards/:slug/follow", async (request, reply) => {
    const user = await requireUser(request);
    const boardId = await findBoardId(request.params.slug);
    await db.insert(boardFollows).values({ userId: user.id, boardId }).onConflictDoNothing();
    return reply.status(204).send();
  });

  app.delete<{ Params: { slug: string } }>("/api/boards/:slug/follow", async (request, reply) => {
    const user = await requireUser(request);
    const boardId = await findBoardId(request.params.slug);
    await db
      .delete(boardFollows)
      .where(and(eq(boardFollows.userId, user.id), eq(boardFollows.boardId, boardId)));
    return reply.status(204).send();
  });

  app.put<{ Params: { slug: string } }>("/api/tags/:slug/follow", async (request, reply) => {
    const user = await requireUser(request);
    const tagId = await findTagId(request.params.slug);
    await db.insert(tagFollows).values({ userId: user.id, tagId }).onConflictDoNothing();
    return reply.status(204).send();
  });

  app.delete<{ Params: { slug: string } }>("/api/tags/:slug/follow", async (request, reply) => {
    const user = await requireUser(request);
    const tagId = await findTagId(request.params.slug);
    await db.delete(tagFollows).where(and(eq(tagFollows.userId, user.id), eq(tagFollows.tagId, tagId)));
    return reply.status(204).send();
  });

  app.get<{ Params: { handle: string } }>("/api/users/:handle/followers", async (request) => {
    const userId = await findActiveUserId(request.params.handle);
    return { users: await listFollowUsers(userId, "followers") } satisfies FollowListResponse;
  });

  app.get<{ Params: { handle: string } }>("/api/users/:handle/following", async (request) => {
    const userId = await findActiveUserId(request.params.handle);
    return { users: await listFollowUsers(userId, "following") } satisfies FollowListResponse;
  });
}
