import type { FastifyReply } from "fastify";

/** 连接表只在单进程内存里，多实例部署跨实例推不到，横向扩容必须换 LISTEN/NOTIFY 或 Redis */

type EventName = "notification" | "post" | "message" | "presence" | "ping";

let onDisconnect: (() => void) | null = null;

export function setOnDisconnect(handler: () => void): void {
  onDisconnect = handler;
}

interface Connection {
  reply: FastifyReply;
  userId: string;
  /** 最近一次心跳时间，用于清理半死连接。 */
  lastSeenAt: number;
}

/** 心跳间隔。25 秒：比多数反向代理 30-60 秒的空闲超时短。 */
export const PING_INTERVAL_MS = 25_000;

const byUser = new Map<string, Set<Connection>>();
const all = new Set<Connection>();

/** 三个响应头都不可省：X-Accel-Buffering: no 关掉 nginx 缓冲，否则前端会一次收到一大坨 */
export function openConnection(reply: FastifyReply, userId: string): void {
  const res = reply.raw;
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  // 先发一个注释行，让客户端立刻认为连接已建立（否则某些代理会一直等首字节）。
  res.write(": connected\n\n");

  const conn: Connection = { reply, userId, lastSeenAt: Date.now() };

  const existing = byUser.get(userId);
  if (existing) existing.add(conn);
  else byUser.set(userId, new Set([conn]));
  all.add(conn);

  // 客户端关闭页面或网络断开时清理，否则 Map 一直涨且每次广播都写一个死连接
  reply.request.raw.on("close", () => closeConnection(conn));
}

function closeConnection(conn: Connection): void {
  all.delete(conn);
  const set = byUser.get(conn.userId);
  if (!set) return;
  set.delete(conn);
  if (set.size === 0) {
    byUser.delete(conn.userId);
    onDisconnect?.();
  }
}

/** 写失败说明连接已断，必须清理，否则它会一直留在表里，每次广播都抛一次异常 */
function write(conn: Connection, event: EventName, data: unknown): boolean {
  try {
    conn.reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    conn.lastSeenAt = Date.now();
    return true;
  } catch {
    closeConnection(conn);
    return false;
  }
}

/** 给一批用户推同一个事件。不在线的用户直接跳过，不排队。 */
export function publishToUsers(userIds: string[], event: EventName, data: unknown): void {
  for (const userId of new Set(userIds)) {
    const set = byUser.get(userId);
    if (!set) continue;
    // 复制一份再遍历：write 失败会从 set 里删元素，边遍历边删会漏掉下一个。
    for (const conn of [...set]) write(conn, event, data);
  }
}

/** 在线名单（去重后的 handle 由调用方补齐，这里只给 userId）。 */
export function onlineUserIds(): string[] {
  return [...byUser.keys()];
}

/** 心跳既让中间设备别掐掉空闲连接，也顺带清掉写 ping 失败的半死连接 */
export function heartbeat(): void {
  // 对所有连接都发 ping，写失败即半死连接，不需要先按 lastSeenAt 分流
  for (const conn of [...all]) {
    write(conn, "ping", {});
  }
}

/** 关掉所有连接。进程退出时调用，避免悬挂的 HTTP 响应拖住 close()。 */
export function closeAllConnections(): void {
  for (const conn of [...all]) {
    try {
      conn.reply.raw.end();
    } catch {
      // 已经断了，忽略。
    }
    closeConnection(conn);
  }
}