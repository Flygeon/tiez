import { useEffect } from "react";
import { useQueryClient } from "@tanstack/preact-query";
import { apiSend } from "@/lib/api";
import type { ThreadDetailResponse } from "@/lib/types";

/** 浏览上报：服务端按 (访客, 主题) 去重，重复调用不加数，故不必自己记报过没有 */
export function useThreadView(threadId: string | undefined, enabled: boolean) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!threadId || !enabled) return;
    let cancelled = false;

    void apiSend<{ viewCount: number }>("POST", `/api/threads/${threadId}/view`)
      .then((result) => {
        // 已经离开这个主题就别再改缓存，否则会把别的主题的详情写花。
        if (cancelled) return;
        queryClient.setQueryData<ThreadDetailResponse>(
          ["thread", threadId],
          (previous) =>
            previous
              ? { ...previous, thread: { ...previous.thread, viewCount: result.viewCount } }
              : previous,
        );
        /** 列表 staleTime 5 分钟，不标脏退回列表会看到加数前的旧值；只失效不重取 */
        void queryClient.invalidateQueries({ queryKey: ["threads"] });
      })
      // 失败无所谓：浏览量不是用户主动操作，弹错只会打扰。
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [threadId, enabled, queryClient]);
}
