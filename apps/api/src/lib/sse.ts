import type { FastifyReply } from "fastify";

/**
 * SSE 连接表。
 *
 * **这是单进程的**。连接存在内存里，多实例部署时每个进程只知道自己那部分连接 ——
 * 用户 A 连在实例 1、用户 B 连在实例 2 时，B 发的消息不会推给 A。
 * 要横向扩容必须换成 Postgres LISTEN/NOTIFY 或 Redis 广播。
 * 这条限制写在这里、也写进 README，不假装它是可扩容方案。
 */

type EventName = "notification" | "post" | "presence" | "ping";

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

/**
 * 建立一条连接。
 *
 * 响应头里的三行都不是可选的：
 *   Content-Type: text/event-stream   —— 浏览器据此启用 EventSource 解析
 *   Cache-Control: no-transform       —— 不让中间层压缩/改写（压缩会把流攒成块）
 *   X-Accel-Buffering: no             —— nginx 默认缓冲响应，漏了它前端会一次收到一大坨
 */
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

  // 客户端关闭页面 / 网络断开时清理。不清理的话 Map 会一直涨，
  // 而且每次广播都会向一个死连接写一次。
  reply.request.raw.on("close", () => closeConnection(conn));
}

function closeConnection(conn: Connection): void {
  all.delete(conn);
  const set = byUser.get(conn.userId);
  if (!set) return;
  set.delete(conn);
  if (set.size === 0) byUser.delete(conn.userId);
}

/**
 * 向单条连接写一个事件。
 *
 * 写失败说明连接已经断了（客户端崩溃、网络黑洞），此时必须清理，
 * 否则这个连接会一直留在表里，每次广播都抛一次异常。
 */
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

export function connectionCount(): number {
  return all.size;

}

/**
 * 心跳。
 *
 * 两个作用：让中间设备别把空闲连接掐掉；顺带清理半死连接 ——
 * 写 ping 失败的那些会被 write() 内部的 catch 清掉。
 * 由 server 在启动时挂一个 setInterval，关闭时 clear。
 */
export function heartbeat(): void {
  // 对所有连接都发 ping；写得失败的会被 write() 内部清掉，
  // 这本身就是半死连接的检测机制 —— 不需要先按 lastSeenAt 分流。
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