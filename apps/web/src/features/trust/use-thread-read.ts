import { useEffect } from "react";
import { reportThreadRead } from "./queries";

/**
 * 读帖计时。
 *
 * 信任等级的「读帖数量 / 读帖时长」只能由客户端上报 —— 服务端拿不到停留时间。
 * 三条边界：
 *   - 只在登录态上报：未登录没有可写的账户，白跑一趟。
 *   - 切到后台就停表：挂着标签页不算在读。
 *   - 关闭页面也要交：unmount 与 pagehide 都触发，靠服务端取最大值（greatest 累进）兜住重复上报。
 *
 * 服务端还有自己的门槛（停留不足 5 秒不记、单帖最多记 3600 秒），
 * 所以这里不过早丢弃过短的停留：5 秒的判定放在一处，别在两处各判一次。
 */
export function useThreadRead(threadId: string | undefined, enabled: boolean) {
  useEffect(() => {
    if (!threadId || !enabled) return;
    let elapsed = 0;
    let startedAt = document.visibilityState === "visible" ? Date.now() : 0;

    const flush = () => {
      if (startedAt > 0) {
        elapsed += Date.now() - startedAt;
        startedAt = 0;
      }
      if (elapsed < 1000) return;
      const seconds = Math.round(elapsed / 1000);
      elapsed = 0;
      // 失败无所谓：读帖不是用户主动操作，弹错只会打扰。
      void reportThreadRead(threadId, seconds);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        startedAt = Date.now();
      } else {
        flush();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [threadId, enabled]);
}
