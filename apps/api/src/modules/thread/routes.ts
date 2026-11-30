import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { notFound } from "../../lib/errors.ts";
import { currentUser } from "../../lib/session.ts";
import { requireUser } from "../auth/routes.ts";
import { patchThreadSchema } from "../post/schema.ts";
import { getSettings } from "../settings/service.ts";
import { recordThreadRead, refreshTrustLevel } from "../user/trust.ts";
import { evaluateAchievements, recordQuestProgress } from "../progression/service.ts";
import { resolveThreadId } from "./repo.ts";
import {
  deleteThread,
  getHotThreads,
  getRelatedThreads,
  getThreadDetail,
  getThreadPosts,
  getThreads,
  patchThread,
  patchThreadStatus,
} from "./service.ts";
import { recordThreadView, viewerKeyFor } from "./views.ts";

/** 读帖上报单独成端点，避免 GET 详情被预取/抓取时误计读帖。 */
const readSchema = z.object({
  seconds: z.number().int().min(0).max(86_400),
  /** 这次读到的最大楼层号；只增不减 */
  floor: z.number().int().min(0).max(1_000_000).optional(),
});

/** 主题状态补丁四字段全可选，未传字段保持原值。 */
const statusSchema = z.object({
  pinned: z.boolean().optional(),
  featured: z.boolean().optional(),
  locked: z.boolean().optional(),
  archived: z.boolean().optional(),
});

export async function threadRoutes(app: FastifyInstance): Promise<void> {
  app.get<{
    Querystring: {
      board?: string;
      tag?: string;
      sort?: string;
      filter?: string;
      cursor?: string;
      limit?: string;
    };
  }>("/api/threads", async (request) => {
    // 登录者要带出阅读进度与屏蔽过滤，所以列表也读会话
    const viewer = await currentUser(request);
    return getThreads(request.query, viewer?.id ?? null);
  });

  app.get("/api/threads/hot", async (request) => {
    const viewer = await currentUser(request);
    return getHotThreads(viewer?.id ?? null);
  });

  app.get<{ Params: { id: string } }>("/api/threads/:id/related", async (request) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("主题不存在");
    return getRelatedThreads(threadId);
  });

  // 详情带登录者以计算点赞 mine 与各层 canEdit/canDelete，未登录 viewer 为 null。
  app.get<{ Params: { id: string } }>("/api/threads/:id", async (request) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("主题不存在");
    const viewer = await currentUser(request);
    return getThreadDetail(threadId, viewer);
  });

  app.get<{
    Params: { id: string };
    Querystring: { afterFloor?: string; limit?: string; authorOnly?: string; sort?: string };
  }>("/api/threads/:id/posts", async (request) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("主题不存在");
    const viewer = await currentUser(request);
    const afterFloor = request.query.afterFloor !== undefined ? Number(request.query.afterFloor) : undefined;
    const limit = request.query.limit !== undefined ? Number(request.query.limit) : undefined;
    return getThreadPosts(threadId, viewer, {
      afterFloor: Number.isFinite(afterFloor) ? afterFloor : undefined,
      limit: Number.isFinite(limit) ? limit : undefined,
      authorOnly: request.query.authorOnly === "true" || request.query.authorOnly === "1",
      sort: request.query.sort === "desc" ? "desc" : "asc",
    });
  });

  /** 改标题 / 标签，作者本人或维护者可为；schema 按站点设置运行时构造。 */
  app.patch<{ Params: { id: string } }>("/api/threads/:id", async (request) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("主题不存在");
    const user = await requireUser(request);
    const input = patchThreadSchema(await getSettings()).parse(request.body);
    return patchThread(user, threadId, input, request.ip);
  });

  /** 置顶 / 精华 / 锁定 / 归档。维护者及以上。 */
  // 软删除主题。作者本人或该板块的维护者。
  app.delete<{ Params: { id: string } }>("/api/threads/:id", async (request, reply) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("主题不存在");
    const user = await requireUser(request);
    await deleteThread(user, threadId, request.ip);
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string } }>("/api/threads/:id/read", async (request, reply) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("主题不存在");
    const user = await requireUser(request);
    const input = readSchema.parse(request.body);
    await recordThreadRead(user.id, threadId, input.seconds, input.floor ?? 0);
    // 读帖是信任等级条件之一，读完顺手重算，频率低不构成压力。
    await refreshTrustLevel(user.id);
    if (input.seconds >= 5) {
      await recordQuestProgress(user.id, "read_thread");
      await evaluateAchievements(user.id);
    }
    return reply.status(204).send();
  });

  /** 浏览上报；未登录也放行，故须显式豁免 CSRF，副作用仅为去重后的 view_count。 */
  app.post<{ Params: { id: string } }>("/api/threads/:id/view", async (request) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("主题不存在");
    const viewer = await currentUser(request);
    const key = viewerKeyFor(viewer, request.ip, request.headers["user-agent"] ?? null);
    const result = await recordThreadView(threadId, key);
    if (!result) throw notFound("主题不存在");
    return result;
  });

  app.put<{ Params: { id: string } }>("/api/threads/:id/status", async (request) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("主题不存在");
    const user = await requireUser(request);
    const input = statusSchema.parse(request.body);
    return patchThreadStatus(user, threadId, input, request.ip);
  });
}