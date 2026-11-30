import { useEffect } from "react";
import { useQueryClient } from "@tanstack/preact-query";
import { reportThreadRead } from "./queries";

/** 视口底边以上出现过的最大楼层号；楼层卡片的 id 是 floor-N */
function maxVisibleFloor(): number {
  let max = 0;
  for (const node of document.querySelectorAll<HTMLElement>('[id^="floor-"]')) {
    if (node.getBoundingClientRect().top >= window.innerHeight) continue;
    const floor = Number(node.id.slice("floor-".length));
    if (Number.isFinite(floor) && floor > max) max = floor;
  }
  return max;
}

/**
 * 读帖时长与阅读进度只能客户端上报；仅登录态、切后台停表、unmount 与 pagehide 都交，
 * 服务端对时长与楼层都取最大值兜重复。
 */
export function useThreadRead(threadId: string | undefined, enabled: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!threadId || !enabled) return;
    let elapsed = 0;
    let startedAt = document.visibilityState === "visible" ? Date.now() : 0;
    let floor = 0;
    let reportedFloor = 0;
    let scrollTimer = 0;

    const sampleFloor = () => {
      floor = Math.max(floor, maxVisibleFloor());
    };

    const flush = () => {
      sampleFloor();
      if (startedAt > 0) {
        elapsed += Date.now() - startedAt;
        startedAt = document.visibilityState === "visible" ? Date.now() : 0;
      }
      const seconds = elapsed >= 1000 ? Math.round(elapsed / 1000) : 0;
      if (seconds === 0 && floor <= reportedFloor) return;
      elapsed = 0;
      reportedFloor = floor;
      // 失败无所谓：读帖不是用户主动操作，弹错只会打扰。
      void reportThreadRead(threadId, seconds, floor).then(() => {
        // 回到列表时「N 新」要跟着消失
        void queryClient.invalidateQueries({ queryKey: ["threads"] });
      });
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        startedAt = Date.now();
      } else {
        flush();
      }
    };

    // 主滚动容器是 <main> 而不是 window，捕获阶段才收得到它的 scroll
    const onScroll = () => {
      if (scrollTimer) return;
      scrollTimer = window.setTimeout(() => {
        scrollTimer = 0;
        sampleFloor();
      }, 300);
    };

    const firstSample = window.setTimeout(sampleFloor, 1000);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("pagehide", flush);

    return () => {
      window.clearTimeout(firstSample);
      window.clearTimeout(scrollTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [threadId, enabled, queryClient]);
}
