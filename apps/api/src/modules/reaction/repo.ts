import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { reactions } from "../../db/schema.ts";

export interface ReactionSummary {
  postId: string;
  count: number;
  mine: boolean;
}

/**
 * 批量取一批楼层的点赞情况。
 *
 * 一次查询取回所有楼层（而不是每层一次 count），因为主题详情一次要渲染几十层，
 * N+1 在本地测不出来，上了真实数据就是几十次往返。
 *
 * viewerId 为 null（未登录）时仍然返回计数，只是 mine 恒为 false ——
 * 未登录用户也应该看到「这层有 12 个人赞过」。
 */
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

/**
 * 点赞 / 取消点赞。
 *
 * 用 onConflictDoNothing + 判断受影响行数，而不是「先查再插」：
 * 后者在并发双击时会让两次请求都通过检查，然后一条插成功一条撞主键报 500。
 * 返回值里带上最新计数，前端不用再查一次。
 */
/**
 * 这个人是不是已经赞过这一层。
 *
 * 点赞接口是幂等的：重复 PUT pressed=true 不该产生第二次「事件」。
 * 加分只在「从没有 → 有」的那一次发生，所以要先知道是不是已经在里面了。
 */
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
