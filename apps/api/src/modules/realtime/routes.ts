import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth/routes.ts";
import { openConnection, onlineUserIds, publishToUsers } from "../../lib/sse.ts";
import { db } from "../../db/client.ts";
import { users } from "../../db/schema.ts";
import { inArray } from "drizzle-orm";

/**
 * 实时事件流（SSE）。
 *
 * 为什么是 SSE 不是 WebSocket：我们只需要「服务端 → 客户端」单向推送，
 * 双向能力换不来任何东西，而 WebSocket 要自己写重连、心跳、upgrade 头，
 * 经过反向代理时配置面也更大。EventSource 自带断线重连。
 */

export async function realtimeRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/events", async (request, reply) => {
    const user = await requireUser(request);

    /**
     * 必须交出自己的 raw 流。
     *
     * Fastify 默认会等 handler 返回后接管响应；一旦返回了，它就不知道这条
     * 连接还要持续写。所以这里要 reply.hijack() 明确说「这条响应归我管」，
     * 之后 Fastify 既不参与写，也不会在某个时刻把它关掉。
     */
    reply.hijack();
    openConnection(reply, user.id);

    // 连上就先推一次在线名单，免得前端要等下一次变化才知道谁在线。
    void pushPresenceToAll();
  });

  /** 在线名单。SSE 之外的轮询兜底，也给「连接刚建立」之前的一次快照。 */
  app.get("/api/presence", async (request) => {
    await requireUser(request);
    return { online: await onlineHandles() };
  });
}

/** 把 userId 列表翻成 handle 列表。给前端显示用。 */
export async function onlineHandles(limit = 200): Promise<string[]> {
  const ids = onlineUserIds().slice(0, limit);
  if (ids.length === 0) return [];
  const rows = await db
    .select({ handle: users.handle })
    .from(users)
    .where(inArray(users.id, ids));
  return rows.map((row) => row.handle);
}

/** 广播当前在线名单。连接建立/断开时调用。 */
export async function pushPresenceToAll(): Promise<void> {
  const ids = onlineUserIds();
  if (ids.length === 0) return;
  const handles = await onlineHandles();
  publishToUsers(ids, "presence", { online: handles });
}