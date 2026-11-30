import { useMutation, useQueryClient } from "@tanstack/preact-query";
import { apiSend } from "@/lib/api";
import type { ThreadPatchResponse } from "@/lib/types";

/**
 * 写操作单独成模块：useMutation 只有真正能改数据的屏才需要，留在 queries.ts 会把
 * @tanstack/query 的 mutation 那半个包拉进首屏依赖图。首屏只读主题列表，用不到它。
 */

/** 改标题/标签后按前缀失效详情、列表、检索：标题变了列表那一条也得跟着变 */
export function usePatchThread(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<
    ThreadPatchResponse,
    unknown,
    { title?: string; tags?: string[]; boardId?: string }
  >({
    mutationFn: (input) => apiSend("PATCH", `/api/threads/${threadId}`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["thread", threadId] });
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
      void queryClient.invalidateQueries({ queryKey: ["search"] });
    },
  });
}

export function useDeleteThread(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<void, unknown, void>({
    mutationFn: () => apiSend("DELETE", `/api/threads/${threadId}`),
    onSuccess: () => {
      // 删掉的主题不该留在任何列表里：列表、检索、feed 都失效。
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
      void queryClient.invalidateQueries({ queryKey: ["search"] });
      void queryClient.invalidateQueries({ queryKey: ["board"] });
      void queryClient.invalidateQueries({ queryKey: ["feed"] });
    },
  });
}
