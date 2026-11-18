import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { notFound } from "../../lib/errors.ts";
import { requireUser } from "../auth/routes.ts";
import { findPostForWrite } from "../post/repo.ts";
import { refreshTrustLevel } from "../user/trust.ts";
import { awardSafely } from "../currency/service.ts";
import { getSettings } from "../settings/service.ts";
import { hasReaction, toggleReaction } from "./repo.ts";

const bodySchema = z.object({ pressed: z.boolean() });

export async function reactionRoutes(app: FastifyInstance): Promise<void> {
  /**
   * 点赞接口用 PUT 而不是 POST：它是幂等的 ——
   * 网络重试、双击、前端乐观更新回滚都可能重发同一个请求，
   * 语义必须是「把状态设成 pressed」而不是「再加一次」。
   */
  app.put<{ Params: { id: string } }>("/api/posts/:id/reaction", async (request) => {
    const user = await requireUser(request);
    const input = bodySchema.parse(request.body);

    const post = await findPostForWrite(request.params.id);
    if (!post) throw notFound("楼层不存在");
    // 已删除/已隐藏的楼层不能再被点赞：它已经不构成可见内容，
    // 保留点赞只会让删除后的楼层继续出现在「我赞过的」里。
    if (post.state !== "visible") throw notFound("楼层不存在");

    const alreadyPressed = await hasReaction(post.id, user.id);
    const result = await toggleReaction(post.id, user.id, input.pressed);

    // 被赞的人收到的赞数变了，可能刚好跨过某一级的门槛。
    // 取消点赞也算一次重算：等级只升不降（computeTrustLevel 是单调的），
    // 重算一次不会有副作用，代码里也就不用写「什么时候才值得算」。
    await refreshTrustLevel(post.authorId);

    // 只在下「赞」时尝试加分，取消点赞不回滚已经记过的账：
    // 回滚等于给「点一下赞、取消、再点」开了刷分的口子，而积分不是实时余额快照。
    // 去重键里带上点赞人，所以同一个人对同一层反复点也只会加一次。
    if (input.pressed && !alreadyPressed && post.authorId !== user.id) {
      const settings = await getSettings();
      await awardSafely({
        userId: post.authorId,
        amount: settings.earnOnLike,
        type: "like_reward",
        referenceType: "post",
        referenceId: `like:${post.id}:${user.id}`,
        description: "楼层获得点赞",
      });
    }

    return result;
  });
}
