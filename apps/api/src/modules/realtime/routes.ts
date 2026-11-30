import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth/routes.ts";
import { openConnection, onlineUserIds, publishToUsers, setOnDisconnect } from "../../lib/sse.ts";
import { db } from "../../db/client.ts";
import { users } from "../../db/schema.ts";
import { inArray } from "drizzle-orm";

/** 实时事件流用 SSE：只需单向推送，EventSource 自带断线重连且反代配置面更小。 */

export async function realtimeRoutes(app: FastifyInstance): Promise<void> {
  setOnDisconnect(() => {
    void pushPresenceToAll();
  });
  app.get("/api/events", async (request, reply) => {
    const user = await requireUser(request);

    /** 必须 reply.hijack() 交出 raw 流，否则 Fastify 会在 handler 返回后接管响应。 */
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