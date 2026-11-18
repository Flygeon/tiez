import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireUser } from "../auth/routes.ts";
import { validationFailed } from "../../lib/errors.ts";
import { getSettings } from "../settings/service.ts";
import { createPost, createThread, deletePost, editPost, getPostById, markSolved } from "./service.ts";
import { createPostSchema, createThreadSchema, updatePostSchema } from "./schema.ts";

/**
 * 发帖与回复的路由。
 *
 * 这里只做三件事：取登录用户、解析请求体、把结果包成响应。
 * 所有权限判定都在 service 里，路由层不出现 if (user.role === ...) ——
 * 权限一旦分散到路由，加一个新入口时就会漏。
 */

export async function postRoutes(app: FastifyInstance): Promise<void> {
  // 建主题（含首楼）。返回 201 与新主题的地址，前端据此跳转。
  app.post("/api/threads", async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await requireUser(request);
    const input = createThreadSchema(await getSettings()).parse(request.body);
    const created = await createThread(user, input);
    return reply.status(201).send(created);
  });

  // 回复。楼层号由服务端在事务里分配，客户端不参与。
  app.post<{ Params: { id: string } }>(
    "/api/threads/:id/posts",
    async (request, reply) => {
      const user = await requireUser(request);
      const input = createPostSchema(await getSettings()).parse(request.body);
      const created = await createPost(user, request.params.id, input);
      return reply.status(201).send(created);
    },
  );

  // 单条楼层。公开可读，隐藏的楼层与已删主题下的楼层都是 404。
  app.get<{ Params: { id: string } }>("/api/posts/:id", async (request) => {
    return getPostById(request.params.id);
  });

  // 编辑楼层。只有作者本人能改，这一点在 service 里判定。
  app.patch<{ Params: { id: string } }>("/api/posts/:id", async (request) => {
    const user = await requireUser(request);
    const input = updatePostSchema(await getSettings()).parse(request.body);
    return editPost(user, request.params.id, input);
  });

  // 软删除楼层。首楼不能单独删，要删就删整个主题。
  app.delete<{ Params: { id: string } }>("/api/posts/:id", async (request, reply) => {
    const user = await requireUser(request);
    await deletePost(user, request.params.id);
    return reply.status(204).send();
  });

  // 采纳答案。body 里 postId 为 null 表示取消采纳。
  app.put<{ Params: { id: string }; Body: { postId?: string | null } }>(
    "/api/threads/:id/solved",
    async (request, reply) => {
      const user = await requireUser(request);
      const raw = request.body?.postId ?? null;
      // 空字符串与 undefined 都当「取消采纳」，但非 UUID 的字符串必须拒绝 ——
      // 否则会把数据库的 invalid input syntax 变成 500。
      const postId = typeof raw === "string" && raw.trim() !== "" ? raw.trim() : null;
      if (postId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(postId)) {
        throw validationFailed("postId 不是合法的 UUID");
      }
      await markSolved(user, request.params.id, postId);
      return reply.status(204).send();
    },
  );
}
