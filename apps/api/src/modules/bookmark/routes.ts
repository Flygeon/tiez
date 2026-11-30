import type { FastifyInstance } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { boards, bookmarks, threads, users } from "../../db/schema.ts";
import { notFound } from "../../lib/errors.ts";
import { requireUser } from "../auth/routes.ts";
import { resolveThreadId } from "../thread/repo.ts";

export async function isThreadBookmarked(userId: string, threadId: string): Promise<boolean> {
  const rows = await db
    .select({ threadId: bookmarks.threadId })
    .from(bookmarks)
    .where(and(eq(bookmarks.userId, userId), eq(bookmarks.threadId, threadId)))
    .limit(1);
  return rows.length > 0;
}

export async function bookmarkRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/bookmarks", async (request) => {
    const user = await requireUser(request);
    const rows = await db
      .select({
        threadId: threads.id,
        threadNumber: threads.number,
        title: threads.title,
        postCount: threads.postCount,
        viewCount: threads.viewCount,
        lastPostedAt: threads.lastPostedAt,
        bookmarkedAt: bookmarks.createdAt,
        boardSlug: boards.slug,
        boardName: boards.name,
        authorHandle: users.handle,
        authorDisplayName: users.displayName,
      })
      .from(bookmarks)
      .innerJoin(threads, eq(bookmarks.threadId, threads.id))
      .innerJoin(boards, eq(threads.boardId, boards.id))
      .innerJoin(users, eq(threads.authorId, users.id))
      .where(and(eq(bookmarks.userId, user.id), sql`${threads.deletedAt} is null`))
      .orderBy(desc(bookmarks.createdAt))
      .limit(100);

    return {
      bookmarks: rows.map((row) => ({
        threadId: row.threadId,
        threadNumber: row.threadNumber,
        title: row.title,
        postCount: row.postCount,
        viewCount: row.viewCount,
        lastPostedAt: row.lastPostedAt.toISOString(),
        bookmarkedAt: row.bookmarkedAt.toISOString(),
        board: { slug: row.boardSlug, name: row.boardName },
        author: { handle: row.authorHandle, displayName: row.authorDisplayName },
      })),
    };
  });

  app.put<{ Params: { id: string } }>("/api/threads/:id/bookmark", async (request, reply) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("主题不存在");
    const user = await requireUser(request);
    const exists = await db
      .select({ id: threads.id })
      .from(threads)
      .where(and(eq(threads.id, threadId), sql`${threads.deletedAt} is null`))
      .limit(1);
    if (exists.length === 0) throw notFound("主题不存在");

    await db
      .insert(bookmarks)
      .values({ userId: user.id, threadId })
      .onConflictDoNothing();
    return reply.status(204).send();
  });

  app.delete<{ Params: { id: string } }>("/api/threads/:id/bookmark", async (request, reply) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("主题不存在");
    const user = await requireUser(request);
    await db
      .delete(bookmarks)
      .where(and(eq(bookmarks.userId, user.id), eq(bookmarks.threadId, threadId)));
    return reply.status(204).send();
  });
}
