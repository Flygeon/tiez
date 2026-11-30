import { type QueryKey, useMutation, useQueryClient } from "@tanstack/preact-query";
import { threadDetailFilter } from "@/features/threads/queries";
import { apiSend } from "@/lib/api";
import type { PollPayload, Post, ReactionSummary } from "@/lib/types";

/**
 * 楼层写操作成功后都失效对应主题详情，因为 postCount 等字段与楼层同在一个响应体。
 * 这里的 threadId 是 UUID，详情却按路由里的楼号缓存，必须走 threadDetailFilter 才对得上
 */

export function useToggleReaction(threadId: string) {
  const queryClient = useQueryClient();

  return useMutation<
    ReactionSummary,
    unknown,
    { postId: string; pressed: boolean },
    { previous: Array<[QueryKey, unknown]> }
  >({
    mutationFn: ({ postId, pressed }) =>
      apiSend<ReactionSummary>("PUT", `/api/posts/${postId}/reaction`, { pressed }),

    // 乐观更新：先改本地缓存再发请求，失败回滚；点赞反馈必须立刻出现
    onMutate: async ({ postId, pressed }) => {
      const filter = threadDetailFilter(threadId);
      await queryClient.cancelQueries(filter);
      const previous = queryClient.getQueriesData(filter);

      queryClient.setQueriesData(filter, (old: unknown) => {
        if (!old || typeof old !== "object") return old;
        const data = old as { posts?: Post[] };
        if (!data.posts) return old;
        return {
          ...data,
          posts: data.posts.map((post) =>
            post.id === postId
              ? {
                  ...post,
                  reaction: {
                    mine: pressed,
                    // 用 mine 的翻转算差值而非 ±1：重复点击时 mine 可能已是目标值
                    count: post.reaction.count + (pressed === post.reaction.mine ? 0 : pressed ? 1 : -1),
                  },
                }
              : post,
          ),
        };
      });

      return { previous };
    },

    onError: (_error, _vars, context) => {
      for (const [key, data] of context?.previous ?? []) {
        queryClient.setQueryData(key, data);
      }
    },

    onSettled: () => {
      // 服务端是权威：拿到真实计数后覆盖乐观值。
      void queryClient.invalidateQueries(threadDetailFilter(threadId));
    },
  });
}

/** 投票 / 改票。成功后整个详情失效：票数、我的选择、总票数都在同一个响应里。 */
export function useCastVote(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<PollPayload, unknown, string>({
    mutationFn: (optionId) => apiSend<PollPayload>("POST", `/api/threads/${threadId}/vote`, { optionId }),
    onSuccess: () => {
      void queryClient.invalidateQueries(threadDetailFilter(threadId));
    },
  });
}

export function useCreatePost(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<Post, unknown, { bodyMd: string; replyToId?: string | null; quotePostId?: string | null }>({
    mutationFn: (input) => apiSend<Post>("POST", `/api/threads/${threadId}/posts`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries(threadDetailFilter(threadId));
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}

export function useUpdatePost(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<Post, unknown, { postId: string; bodyMd: string }>({
    mutationFn: ({ postId, bodyMd }) =>
      apiSend<Post>("PATCH", `/api/posts/${postId}`, { bodyMd }),
    onSuccess: () => {
      void queryClient.invalidateQueries(threadDetailFilter(threadId));
    },
  });
}

export function useDeletePost(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<void, unknown, { postId: string }>({
    mutationFn: ({ postId }) => apiSend<void>("DELETE", `/api/posts/${postId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries(threadDetailFilter(threadId));
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}

export function useMarkSolved(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<void, unknown, { postId: string | null }>({
    mutationFn: ({ postId }) =>
      apiSend<void>("PUT", `/api/threads/${threadId}/solved`, { postId }),
    onSuccess: () => {
      void queryClient.invalidateQueries(threadDetailFilter(threadId));
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}

/** 举报不做乐观更新也不失效查询：用户这边看不到变化，提前失效只会让页面白闪一次 */
export function useCreateReport() {
  return useMutation<{ id: string }, unknown, { postId: string; reason: string; detail?: string }>({
    mutationFn: (input) => apiSend<{ id: string }>("POST", "/api/reports", input),
  });
}
