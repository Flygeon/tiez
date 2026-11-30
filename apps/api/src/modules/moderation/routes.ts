import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { validationFailed } from "../../lib/errors.ts";
import { requireUser } from "../auth/routes.ts";
import {
  changePostVisibility,
  changeUserSuspension,
  createReport,
  deleteUserAccount,
  getAuditLog,
  getReportQueue,
  resolveReportById,
} from "./service.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value: string, label: string): string {
  if (!UUID.test(value)) throw validationFailed(`${label} 不是合法的 UUID`);
  return value;
}

const reportSchema = z.object({
  postId: z.string().uuid().nullish(),
  threadId: z.string().uuid().nullish(),
  reason: z.string().trim().min(1, "请选择举报理由").max(64),
  detail: z.string().trim().max(1000).optional(),
});

const resolveSchema = z.object({
  status: z.enum(["accepted", "rejected"]),
  resolution: z.string().trim().max(500).optional(),
});

const batchSchema = resolveSchema.extend({
  ids: z.array(z.string().uuid()).min(1).max(100),
});

const visibilitySchema = z.object({
  state: z.enum(["visible", "hidden", "deleted"]),
});

const suspensionSchema = z.object({
  suspended: z.boolean(),
});

export async function moderationRoutes(app: FastifyInstance): Promise<void> {
  // 举报入口对任何登录用户开放——举报是普通用户制止坏内容的主要手段。
  app.post("/api/reports", async (request, reply) => {
    const user = await requireUser(request);
    const input = reportSchema.parse(request.body);
    const created = await createReport(user, input, request.ip);
    return reply.status(201).send(created);
  });

  app.get<{ Querystring: { status?: string; cursor?: string; limit?: string } }>(
    "/api/moderation/reports",
    async (request) => {
      const user = await requireUser(request);
      return getReportQueue(user, request.query);
    },
  );

  app.post<{ Params: { id: string } }>("/api/moderation/reports/:id/resolve", async (request, reply) => {
    const user = await requireUser(request);
    const id = assertUuid(request.params.id, "举报 id");
    const input = resolveSchema.parse(request.body);
    await resolveReportById(user, id, input, request.ip);
    return reply.status(204).send();
  });

  /** 批量处理：逐条走单条逻辑（各自留审计、各自回告举报人），已处理过的跳过 */
  app.post("/api/moderation/reports/batch", async (request) => {
    const user = await requireUser(request);
    const input = batchSchema.parse(request.body);
    let done = 0;
    for (const id of input.ids) {
      try {
        await resolveReportById(user, id, { status: input.status, resolution: input.resolution }, request.ip);
        done += 1;
      } catch {
        // 单条失败（已处理、不存在）不影响其余
      }
    }
    return { done, total: input.ids.length };
  });

  app.put<{ Params: { id: string } }>("/api/moderation/posts/:id/visibility", async (request, reply) => {
    const user = await requireUser(request);
    const id = assertUuid(request.params.id, "楼层 id");
    const input = visibilitySchema.parse(request.body);
    await changePostVisibility(user, id, input.state, request.ip);
    return reply.status(204).send();
  });

  app.put<{ Params: { id: string } }>("/api/moderation/users/:id/suspension", async (request, reply) => {
    const user = await requireUser(request);
    const id = assertUuid(request.params.id, "用户 id");
    const input = suspensionSchema.parse(request.body);
    const result = await changeUserSuspension(user, id, input.suspended, request.ip);
    return reply.send(result);
  });

  /** 删除账号仅管理员可做；返回 mode 区分 hard 真删与 soft 注销。 */
  app.delete<{ Params: { id: string } }>("/api/moderation/users/:id", async (request, reply) => {
    const user = await requireUser(request);
    const id = assertUuid(request.params.id, "用户 id");
    const result = await deleteUserAccount(user, id, request.ip);
    return reply.send(result);
  });

  app.get<{ Querystring: { cursor?: string; limit?: string; actor?: string; action?: string } }>(
    "/api/moderation/audit",
    async (request) => {
      const user = await requireUser(request);
      return getAuditLog(user, request.query);
    },
  );
}