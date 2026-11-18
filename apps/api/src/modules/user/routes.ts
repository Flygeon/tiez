import type { FastifyInstance } from "fastify";
import { currentUser } from "../../lib/session.ts";
import { loadTrustProgress } from "./trust.ts";
import { getProfile, getProfileThreads } from "./service.ts";

export async function userRoutes(app: FastifyInstance): Promise<void> {
  /** 公开资料。不需要登录：成员主页是社区的名片。 */
  app.get<{ Params: { handle: string } }>("/api/users/:handle", async (request) =>
    getProfile(request.params.handle),
  );

  app.get<{ Params: { handle: string } }>("/api/users/:handle/threads", async (request) => {
    const threads = await getProfileThreads(request.params.handle);
    return { threads };
  });

  /**
   * 我的信任等级进度：离下一档还差什么。
   *
   * 只给本人：别人的统计（读了多少帖、停留多久）是行为痕迹，
   * 公开页面上只展示等级本身（PublicProfile.trustLevel），不展示过程。
   */
  app.get("/api/users/me/trust", async (request) => {
    const user = await currentUser(request);
    if (!user) return { progress: null };
    return { progress: await loadTrustProgress(user.id) };
  });
}
