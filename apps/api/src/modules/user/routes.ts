import type { FastifyInstance } from "fastify";
import { and, ilike, ne, or } from "drizzle-orm";
import type { ProfilePostsResponse, ProfileThreadsResponse, PublicProfile } from "@tiez/shared";
import { db } from "../../db/client.ts";
import { users } from "../../db/schema.ts";
import { currentUser } from "../../lib/session.ts";
import { loadTrustProgress } from "./trust.ts";
import { getProfile, getProfilePosts, getProfileThreads } from "./service.ts";

export async function userRoutes(app: FastifyInstance): Promise<void> {
  /** @提及自动补全候选；必须注册在 /api/users/:handle 之前。 */
  app.get<{ Querystring: { q?: string } }>("/api/users/suggest", async (request) => {
    const q = (request.query.q ?? "").trim();
    if (!q) return { users: [] };
    const pattern = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
    const rows = await db
      .select({
        handle: users.handle,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
      })
      .from(users)
      .where(
        and(
          ne(users.status, "deleted"),
          or(ilike(users.handle, pattern), ilike(users.displayName, pattern)),
        ),
      )
      .limit(8);
    return { users: rows };
  });

  /** 公开资料。不需要登录：成员主页是社区的名片。 */
  app.get<{ Params: { handle: string } }>("/api/users/:handle", async (request) => {
    const viewer = await currentUser(request);
    return getProfile(request.params.handle, viewer?.id ?? null) satisfies Promise<PublicProfile>;
  });

  app.get<{ Params: { handle: string } }>("/api/users/:handle/threads", async (request) => {
    const threads = await getProfileThreads(request.params.handle);
    return { threads } satisfies ProfileThreadsResponse;
  });

  app.get<{ Params: { handle: string } }>("/api/users/:handle/posts", async (request) => {
    const posts = await getProfilePosts(request.params.handle);
    return { posts } satisfies ProfilePostsResponse;
  });

  /** 我的信任等级进度只给本人：读帖与停留是行为痕迹，公开页只展示等级本身。 */
  app.get("/api/users/me/trust", async (request) => {
    const user = await currentUser(request);
    if (!user) return { progress: null };
    return { progress: await loadTrustProgress(user.id) };
  });
}
