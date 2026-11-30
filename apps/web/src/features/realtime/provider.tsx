import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/preact-query";
import { threadDetailFilter } from "@/features/threads/queries";
import { apiGet } from "@/lib/api";
import type { PresencePayload, PostEventPayload } from "@/lib/types";

/** SSE 一条连接承载 notification/post/presence/ping；断线必须降级到轮询，未登录不建连接 */

export interface RealtimeContextValue {
  /** SSE 当前是否连着。false 时未读数靠轮询兜底。 */
  connected: boolean;
  /** 在线成员的 handle 列表。 */
  online: string[];
}

/** 60 秒收不到任何事件即判死：中间层拦截时 EventSource 停在 open 且从不发 error */
const SILENCE_TIMEOUT_MS = 60_000;

/** 看门狗的检查间隔。比超时短得多，保证发现得及时。 */
const WATCHDOG_INTERVAL_MS = 15_000;

/** 断线期间在线名单的轮询间隔。与未读数的 20 秒错开：它换的是一个快照，不需要更密。 */
const PRESENCE_POLL_MS = 60_000;

const RealtimeContext = createContext<RealtimeContextValue>({ connected: false, online: [] });

export function RealtimeProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  const [online, setOnline] = useState<string[]>([]);

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      setOnline([]);
      return;
    }

    let disposed = false;
    let source: EventSource | null = null;
    let lastEventAt = Date.now();
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    /** 建一条新连接。看门狗判定超时后会再调它一次。 */
    function connect(): void {
      if (disposed) return;
      lastEventAt = Date.now();

      const next = new EventSource("/api/events");
      source = next;

      const markAlive = () => {
        lastEventAt = Date.now();
        if (!disposed) setConnected(true);
      };

      next.addEventListener("open", markAlive);
      // 心跳同样是存活的证据，漏了它安静但健康的连接会在 60 秒后被误判为断开
      next.addEventListener("ping", markAlive);

      next.addEventListener("notification", (event) => {
        markAlive();
        const data = JSON.parse((event as MessageEvent).data) as { unread: number };
        // 直接写缓存而不是失效重取：未读数是服务端刚算好的。
        queryClient.setQueryData(["unread-count"], { unread: data.unread });
        void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      });

      next.addEventListener("post", (event) => {
        markAlive();
        const data = JSON.parse((event as MessageEvent).data) as PostEventPayload;
        // 只失效这一条主题，不动列表：整体失效会让正在读的列表跳一下。
        // data.threadId 是 UUID，详情按楼号缓存，按缓存内容比对才对得上
        void queryClient.invalidateQueries(threadDetailFilter(data.threadId));
      });

      next.addEventListener("message", () => {
        markAlive();
        void queryClient.invalidateQueries({ queryKey: ["unread-messages"] });
        void queryClient.invalidateQueries({ queryKey: ["messages"] });
      });

      next.addEventListener("presence", (event) => {
        markAlive();
        const data = JSON.parse((event as MessageEvent).data) as PresencePayload;
        setOnline(data.online);
      });

      next.addEventListener("error", () => {
        if (disposed) return;
        // 立刻让轮询接管，不要等看门狗；重连交给 EventSource 自己（默认 3 秒）。
        setConnected(false);
      });
    }

    connect();

    /** 静默超时就主动 close 再重建：卡在 open 的连接不 close 会一直误判为已连接 */
    const watchdog = setInterval(() => {
      if (disposed) return;
      if (Date.now() - lastEventAt <= SILENCE_TIMEOUT_MS) return;

      setConnected(false);
      try {
        source?.close();
      } catch {
        // 已经断了。
      }
      source = null;

      if (reconnectTimer) clearTimeout(reconnectTimer);
      // 稍等一下再重连：立刻重连在服务端真的挂掉时会变成紧循环。
      reconnectTimer = setTimeout(() => connect(), 3000);
    }, WATCHDOG_INTERVAL_MS);

    return () => {
      disposed = true;
      clearInterval(watchdog);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        source?.close();
      } catch {
        // 已经断了。
      }
      source = null;
    };
  }, [enabled, queryClient]);

  /** presence 只在有人上下线时推，断线期间名单会停住，故未连上时先取快照再 60 秒轮询 */
  useEffect(() => {
    if (!enabled) {
      setOnline([]);
      return;
    }
    if (connected) return;

    let disposed = false;
    let controller: AbortController | null = null;

    async function load(): Promise<void> {
      controller?.abort();
      const next = new AbortController();
      controller = next;
      try {
        const data = await apiGet<PresencePayload>("/api/presence", next.signal);
        if (!disposed) setOnline(data.online);
      } catch {
        // 断线期间取不到是常态，等下一次轮询。
      }
    }

    void load();
    const timer = setInterval(() => void load(), PRESENCE_POLL_MS);

    return () => {
      disposed = true;
      controller?.abort();
      clearInterval(timer);
    };
  }, [enabled, connected]);

  return (
    <RealtimeContext.Provider value={{ connected, online }}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime(): RealtimeContextValue {
  return useContext(RealtimeContext);
}