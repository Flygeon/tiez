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

/**
 * 板块列表带主题数。
 *
 * 用 left join + count 一次性拿全，不在应用层循环查每个板块的主题数——
 * 那是 N+1，板块一多就会把连接池占满。
 * 已归档的主题不计入，与 threads_board_recent 索引的 where 条件保持一致。
 */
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
    // lower() 而不是 eq()：slug 的唯一性建立在 lower(slug) 上，
    // 查询条件必须跟索引表达式一致，否则这条查询用不上唯一索引。
    .where(sql`lower(${boards.slug}) = lower(${slug})`)
    .leftJoin(threads, and(eq(threads.boardId, boards.id), sql`${threads.status} <> 'archived' and ${threads.deletedAt} is null`))
    .groupBy(boards.id, boards.slug, boards.name, boards.summary, boards.position)
    .limit(1);

  const row = rows[0];
  return row ? { ...row, threadCount: Number(row.threadCount) } : null;
}

export async function boardExists(slug: string): Promise<boolean> {
  const rows = await db
    .select({ one: sql`1` })
    .from(boards)
    .where(sql`lower(${boards.slug}) = lower(${slug})`)
    .limit(1);
  return rows.length > 0;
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

/**
 * 整组替换某个板块的版主。
 *
 * 用「先删后插」而不是逐条 diff：这个列表最多几十行，事务里一次做完最省心；
 * 而且版主名单不是需要保留历史的东西——谁加的、什么时候加的，审计里有。
 */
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
