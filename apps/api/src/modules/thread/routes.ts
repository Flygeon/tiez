import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { currentUser } from "../../lib/session.ts";
import { requireUser } from "../auth/routes.ts";
import { patchThreadSchema } from "../post/schema.ts";
import { getSettings } from "../settings/service.ts";
import { recordThreadRead, refreshTrustLevel } from "../user/trust.ts";
import { deleteThread, getThreadDetail, getThreads, patchThread, patchThreadStatus } from "./service.ts";

/**
 * 读帖上报：前端在离开主题页时发一次停留秒数。
 *
 * 单独一个端点而不是塞进 GET 详情里：详情会被预取、会被机器人抓，
 * 把它当成「读了」会让读帖条件失去意义。
 */
const readSchema = z.object({ seconds: z.number().int().min(0).max(86_400) });

/**
 * 主题状态补丁。
 *
 * 四个字段全可选：只传 `pinned` 就只改置顶，别的保持原值。
 * 这与 repo 里「undefined 表示不改」的约定一致 —— 用 false 兜底会误清其他位。
 */
const statusSchema = z.object({
  pinned: z.boolean().optional(),
  featured: z.boolean().optional(),
  locked: z.boolean().optional(),
  archived: z.boolean().optional(),
});

export async function threadRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { board?: string; sort?: string; filter?: string; cursor?: string; limit?: string } }>(
    "/api/threads",
    async (request) => getThreads(request.query),
  );

  // 详情要带上登录者：点赞的 mine、每层的 canEdit / canDelete 都取决于它。
  // 未登录也能看，viewer 为 null。
  app.get<{ Params: { id: string } }>("/api/threads/:id", async (request) => {
    const viewer = await currentUser(request);
    return getThreadDetail(request.params.id, viewer);
  });

  /**
   * 改标题 / 标签。作者本人或维护者。
   *
   * schema 在运行时按站点设置构造：标签个数上限与标题长度都来自设置，
   * 写死在模块级 const 里就改不动了。
   */
  app.patch<{ Params: { id: string } }>("/api/threads/:id", async (request) => {
    const user = await requireUser(request);
    const input = patchThreadSchema(await getSettings()).parse(request.body);
    return patchThread(user, request.params.id, input, request.ip);
  });

  /** 置顶 / 精华 / 锁定 / 归档。维护者及以上。 */
  // 软删除主题。作者本人或该板块的维护者。
  app.delete<{ Params: { id: string } }>("/api/threads/:id", async (request, reply) => {
    const user = await requireUser(request);
    await deleteThread(user, request.params.id, request.ip);
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string } }>("/api/threads/:id/read", async (request, reply) => {
    const user = await requireUser(request);
    const input = readSchema.parse(request.body);
    await recordThreadRead(user.id, request.params.id, input.seconds);
    // 读帖是信任等级的条件之一，读完顺手重算一次。
    // 重算是几条聚合查询，但一个人离开主题页顶多一分钟一次，不构成压力。
    await refreshTrustLevel(user.id);
    return reply.status(204).send();
  });

  app.put<{ Params: { id: string } }>("/api/threads/:id/status", async (request) => {
    const user = await requireUser(request);
    const input = statusSchema.parse(request.body);
    return patchThreadStatus(user, request.params.id, input, request.ip);
  });
}