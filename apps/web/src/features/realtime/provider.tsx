import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/preact-query";
import type { PresencePayload, PostEventPayload } from "@/lib/types";

/**
 * 实时连接（SSE）。
 *
 * 一条连接承载四类事件：notification（未读数变了）、post（订阅的主题有新楼层）、
 * presence（在线名单变了）、ping（服务端心跳）。
 *
 * **断线必须降级到轮询**：SSE 挂掉不等于实时功能消失，用户仍应看到未读数更新。
 * 未登录不建连接：/api/events 要求登录，硬连只会反复 401。
 */

export interface RealtimeContextValue {
  /** SSE 当前是否连着。false 时未读数靠轮询兜底。 */
  connected: boolean;
  /** 在线成员的 handle 列表。 */
  online: string[];
}

/**
 * 多久收不到任何事件就认为连接已经死了。
 *
 * 服务端每 25 秒发一次 ping，60 秒足以覆盖两次心跳。
 * 之所以需要这个「静默检测」而不是只依赖 error：实测当请求被中间层
 * （代理、防火墙、CDP 拦截）挡住时，EventSource 会一直停在 open 状态、
 * 一次 error 都不发 —— 那时 connected 会永远为 true，轮询永远不会恢复。
 */
const SILENCE_TIMEOUT_MS = 60_000;

/** 看门狗的检查间隔。比超时短得多，保证发现得及时。 */
const WATCHDOG_INTERVAL_MS = 15_000;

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
      // 服务端心跳同样是「活着」的证据。漏了它，一条安静但健康的连接
      // 会在 60 秒后被误判为断开，轮询白白接管。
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
        void queryClient.invalidateQueries({ queryKey: ["thread", data.threadId] });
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

    /**
     * 看门狗：静默超过阈值就主动断开并重建。
     *
     * 主动 close 是为了让 EventSource 内部状态归零 —— 一条卡在 open 的
     * 连接既不会发事件也不会报错，留着它只会让 connected 一直错下去。
     */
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

  return (
    <RealtimeContext.Provider value={{ connected, online }}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime(): RealtimeContextValue {
  return useContext(RealtimeContext);
}