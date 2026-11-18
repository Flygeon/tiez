import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { pollOptions, pollVotes, threads } from "../../db/schema.ts";

/**
 * 投票的数据访问。
 *
 * 票数不落计数器：读取时 count 一次，写入时只 upsert 一行票。
 * 这样「改票」天然是更新同一行，不会留下两条记录需要清理。
 */

export interface PollOptionRow {
  id: string;
  label: string;
  votes: number;
}

/** 选项按 position 排序，票数用左连接现算 —— 没人投的选项也要出现（votes 为 0）。 */
export async function listPollOptions(threadId: string): Promise<PollOptionRow[]> {
  const rows = await db
    .select({
      id: pollOptions.id,
      label: pollOptions.label,
      position: pollOptions.position,
      votes: sql<number>`count(${pollVotes.id})::int`,
    })
    .from(pollOptions)
    .leftJoin(pollVotes, eq(pollVotes.optionId, pollOptions.id))
    .where(eq(pollOptions.threadId, threadId))
    .groupBy(pollOptions.id, pollOptions.label, pollOptions.position)
    .orderBy(asc(pollOptions.position));

  return rows.map((row) => ({ id: row.id, label: row.label, votes: row.votes }));
}

/**
 * 投票的可见性设置与发帖人。
 *
 * 单独查一次而不是把字段塞进 listPollOptions：票数和可见性来自两张表，
 * 混在一条 group by 里会让「谁有权看」这件事藏在聚合查询里。
 */
export async function findPollThreadMeta(
  threadId: string,
): Promise<{ authorId: string; visibility: "public" | "after_vote" | "author_only" } | null> {
  const rows = await db
    .select({ authorId: threads.authorId, visibility: threads.pollVisibility })
    .from(threads)
    .where(eq(threads.id, threadId))
    .limit(1);

  return rows[0] ?? null;
}

/** 当前用户投的是哪一项。没投过返回 null。 */
export async function findMyVote(threadId: string, userId: string): Promise<string | null> {
  const rows = await db
    .select({ optionId: pollVotes.optionId })
    .from(pollVotes)
    .where(and(eq(pollVotes.threadId, threadId), eq(pollVotes.userId, userId)))
    .limit(1);

  return rows[0]?.optionId ?? null;
}

/** 校验选项确实属于这个主题，避免拿别人的选项 id 来投票。 */
export async function findPollOption(
  threadId: string,
  optionId: string,
): Promise<{ id: string } | null> {
  const rows = await db
    .select({ id: pollOptions.id })
    .from(pollOptions)
    .where(and(eq(pollOptions.id, optionId), eq(pollOptions.threadId, threadId)))
    .limit(1);

  return rows[0] ?? null;
}

/** 投票 / 改票。唯一索引把「同一个人的第二票」变成对同一条记录的更新。 */
export async function upsertVote(
  threadId: string,
  optionId: string,
  userId: string,
): Promise<void> {
  await db
    .insert(pollVotes)
    .values({ threadId, optionId, userId })
    .onConflictDoUpdate({
      target: [pollVotes.threadId, pollVotes.userId],
      set: { optionId, createdAt: new Date() },
    });
}