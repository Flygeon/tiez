import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth/routes.ts";
import {
  blockPeer,
  getBlocks,
  getConversation,
  getConversations,
  getUnreadMessages,
  sendMessage,
  unblockPeer,
} from "./service.ts";

const sendSchema = z.object({
  body: z.string().max(2000, "私信最多 2000 个字符"),
});

/**
 * 私信与屏蔽的路由。
 *
 * 全部需要登录：未登录的人既没有收件箱，也没有可被屏蔽的身份。
 * /api/messages/unread 必须注册在 /api/messages/:handle 之前，
 * 否则 "unread" 会被当成一个用户名（Fastify 按注册顺序匹配）。
 */
export async function messageRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/messages/conversations", async (request) => {
    const user = await requireUser(request);
    return getConversations(user);
  });

  app.get("/api/messages/unread", async (request) => {
    const user = await requireUser(request);
    return getUnreadMessages(user);
  });

  app.get<{ Params: { handle: string } }>("/api/messages/:handle", async (request) => {
    const user = await requireUser(request);
    return getConversation(user, request.params.handle);
  });

  app.post<{ Params: { handle: string } }>("/api/messages/:handle", async (request, reply) => {
    const user = await requireUser(request);
    const input = sendSchema.parse(request.body);
    const created = await sendMessage(user, request.params.handle, input.body);
    // 201：这是一次创建。前端据此把消息追加进对话，而不是当成重发。
    return reply.status(201).send(created);
  });

  app.get("/api/blocks", async (request) => {
    const user = await requireUser(request);
    return getBlocks(user);
  });

  app.put<{ Params: { handle: string } }>("/api/blocks/:handle", async (request) => {
    const user = await requireUser(request);
    return blockPeer(user, request.params.handle);
  });

  app.delete<{ Params: { handle: string } }>("/api/blocks/:handle", async (request) => {
    const user = await requireUser(request);
    return unblockPeer(user, request.params.handle);
  });
}