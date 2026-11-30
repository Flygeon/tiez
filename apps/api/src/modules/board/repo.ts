import { and, count, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { boardModerators, boards, threads, users } from "../../db/schema.ts";

export interface BoardWithCount {
  id: string;
  slug: string;
  name: string;
  summary: string | null;
  position: number;
  threadCount: number;
}

/** 板块列表带主题数：left join + count 一次取全，已归档的排除须与索引 where 一致。 */
export async function listBoardsWithCount(): Promise<BoardWithCount[]> {
  const rows = await db
    .select({
      id: boards.id,
      slug: boards.slug,
      name: boards.name,
      summary: boards.summary,
      position: boards.position,
      threadCount: count(threads.id),
    })
    .from(boards)
    .leftJoin(threads, and(eq(threads.boardId, boards.id), sql`${threads.status} <> 'archived' and ${threads.deletedAt} is null`))
    .groupBy(boards.id, boards.slug, boards.name, boards.summary, boards.position)
    .orderBy(boards.position, boards.slug);

  return rows.map((row) => ({ ...row, threadCount: Number(row.threadCount) }));
}

export async function findBoardBySlug(slug: string): Promise<BoardWithCount | null> {
  const rows = await db
    .select({
      id: boards.id,
      slug: boards.slug,
      name: boards.name,
      summary: boards.summary,
      position: boards.position,
      threadCount: count(threads.id),
    })
    .from(boards)
    // slug 唯一性建在 lower(slug) 上，查询也必须用 lower() 才走唯一索引。
    .where(sql`lower(${boards.slug}) = lower(${slug})`)
    .leftJoin(threads, and(eq(threads.boardId, boards.id), sql`${threads.status} <> 'archived' and ${threads.deletedAt} is null`))
    .groupBy(boards.id, boards.slug, boards.name, boards.summary, boards.position)
    .limit(1);

  const row = rows[0];
  return row ? { ...row, threadCount: Number(row.threadCount) } : null;
}


/* ---------- 板块版主 ---------- */

export interface BoardModeratorItem {
  id: string;
  handle: string;
  displayName: string;
  role: "member" | "veteran" | "moderator" | "admin";
}

export async function listBoardModerators(boardId: string): Promise<BoardModeratorItem[]> {
  const rows = await db
    .select({
      id: users.id,
      handle: users.handle,
      displayName: users.displayName,
      role: users.role,
    })
    .from(boardModerators)
    .innerJoin(users, eq(users.id, boardModerators.userId))
    .where(eq(boardModerators.boardId, boardId))
    .orderBy(users.handle);

  return rows;
}

/** 整组替换版主：事务内先删后插，名单不需要保留历史。 */
export async function replaceBoardModerators(
  boardId: string,
  userIds: string[],
  addedBy: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(boardModerators).where(eq(boardModerators.boardId, boardId));
    if (userIds.length === 0) return;
    await tx
      .insert(boardModerators)
      .values(userIds.map((userId) => ({ boardId, userId, addedBy })))
      .onConflictDoNothing();
  });
}

export async function isBoardModerator(userId: string, boardId: string): Promise<boolean> {
  const rows = await db
    .select({ one: sql`1` })
    .from(boardModerators)
    .where(and(eq(boardModerators.userId, userId), eq(boardModerators.boardId, boardId)))
    .limit(1);
  return rows.length > 0;
}
