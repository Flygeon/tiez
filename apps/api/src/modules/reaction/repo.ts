import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { reactions } from "../../db/schema.ts";

export interface ReactionSummary {
  postId: string;
  count: number;
  mine: boolean;
}

/** 批量取楼层点赞；viewerId 为 null 时仍返回计数但 mine 恒为 false。 */
export async function summarizeReactions(
  postIds: string[],
  viewerId: string | null,
): Promise<Map<string, ReactionSummary>> {
  const result = new Map<string, ReactionSummary>();
  if (postIds.length === 0) return result;

  const rows = await db
    .select({
      postId: reactions.postId,
      count: sql<number>`count(*)::int`,
      mine: viewerId
        ? sql<boolean>`bool_or(${reactions.userId} = ${viewerId})`
        : sql<boolean>`false`,
    })
    .from(reactions)
    .where(inArray(reactions.postId, postIds))
    .groupBy(reactions.postId);

  for (const row of rows) {
    result.set(row.postId, { postId: row.postId, count: row.count, mine: row.mine });
  }

  // 没有点赞的楼层不会出现在 group by 结果里，补 0 让前端不用判空。
  for (const postId of postIds) {
    if (!result.has(postId)) result.set(postId, { postId, count: 0, mine: false });
  }

  return result;
}

/** 点赞/取消点赞用 onConflictDoNothing 判影响行数，返回最新计数。 */
/** 是否已赞：点赞幂等，加分只在从无到有时发生。 */
export async function hasReaction(postId: string, userId: string): Promise<boolean> {
  const rows = await db
    .select({ postId: reactions.postId })
    .from(reactions)
    .where(and(eq(reactions.postId, postId), eq(reactions.userId, userId)))
    .limit(1);
  return rows.length > 0;
}

export async function toggleReaction(
  postId: string,
  userId: string,
  pressed: boolean,
): Promise<{ count: number; mine: boolean }> {
  if (pressed) {
    await db.insert(reactions).values({ postId, userId }).onConflictDoNothing();
  } else {
    await db
      .delete(reactions)
      .where(and(eq(reactions.postId, postId), eq(reactions.userId, userId)));
  }

  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reactions)
    .where(eq(reactions.postId, postId));

  return { count: rows[0]?.count ?? 0, mine: pressed };
}
