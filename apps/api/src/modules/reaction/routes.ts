import type { FastifyInstance } from "fastify";
import { and, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/client.ts";
import { reactions } from "../../db/schema.ts";
import { forbidden, notFound } from "../../lib/errors.ts";
import { requireUser } from "../auth/routes.ts";
import { findPostForWrite } from "../post/repo.ts";
import { getTrustLevelLimits, refreshTrustLevel } from "../user/trust.ts";
import { evaluateAchievements, recordQuestProgress } from "../progression/service.ts";
import { hasReaction, toggleReaction } from "./repo.ts";

const bodySchema = z.object({ pressed: z.boolean() });

export async function reactionRoutes(app: FastifyInstance): Promise<void> {
  /** 点赞用 PUT 因其幂等：重试、双击、乐观回滚都只是把状态设成 pressed。 */
  app.put<{ Params: { id: string } }>("/api/posts/:id/reaction", async (request) => {
    const user = await requireUser(request);
    const input = bodySchema.parse(request.body);

    const post = await findPostForWrite(request.params.id);
    if (!post) throw notFound("楼层不存在");
    // 已删除/已隐藏楼层不能再点赞。
    if (post.state !== "visible") throw notFound("楼层不存在");

    const alreadyPressed = await hasReaction(post.id, user.id);
    if (input.pressed && !alreadyPressed) {
      const limits = await getTrustLevelLimits(user.trustLevel);
      if (limits.dailyLikeLimit > 0) {
        const since = new Date(Date.now() - 86_400_000);
        const [cnt] = await db
          .select({ total: sql<number>`count(*)::int` })
          .from(reactions)
          .where(and(eq(reactions.userId, user.id), gte(reactions.createdAt, since)));
        if ((cnt?.total ?? 0) >= limits.dailyLikeLimit) {
          throw forbidden(`当前信任等级每天最多点赞 ${limits.dailyLikeLimit} 次`);
        }
      }
    }
    const result = await toggleReaction(post.id, user.id, input.pressed);

    // 被赞者赞数变了，顺手重算等级；等级单调只升不降。
    await refreshTrustLevel(post.authorId);

    if (input.pressed && !alreadyPressed && post.authorId !== user.id) {
      await recordQuestProgress(user.id, "give_like");
      await recordQuestProgress(post.authorId, "receive_like");
      await evaluateAchievements(post.authorId);
    }

    return result;
  });
}
