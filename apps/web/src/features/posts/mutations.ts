import { useMutation, useQueryClient } from "@tanstack/preact-query";
import { apiSend } from "@/lib/api";
import type { PollPayload, Post, ReactionSummary } from "@/lib/types";

/**
 * 楼层的写操作。
 *
 * 每个 mutation 成功后都失效同一个前缀 ["thread", id] —— 因为一层的
 * 改动会连着改主题的 postCount、lastPostedAt、solvedPostId，
 * 而这些字段和楼层在同一个响应体里。分别失效只会漏掉其中一个。
 *
 * 点赞是例外，它走乐观更新：一个赞不值得让整页转一次加载态。
 */

export function useToggleReaction(threadId: string) {
  const queryClient = useQueryClient();

  return useMutation<
    ReactionSummary,
    unknown,
    { postId: string; pressed: boolean },
    { previous: unknown }
  >({
    mutationFn: ({ postId, pressed }) =>
      apiSend<ReactionSummary>("PUT", `/api/posts/${postId}/reaction`, { pressed }),

    // 乐观更新：先改本地缓存，再发请求。失败时回滚。
    // 点赞的反馈必须立刻出现，等一个来回再变色会显得没响应。
    onMutate: async ({ postId, pressed }) => {
      await queryClient.cancelQueries({ queryKey: ["thread", threadId] });
      const previous = queryClient.getQueryData(["thread", threadId]);

      queryClient.setQueryData(["thread", threadId], (old: unknown) => {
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
                    // 用 mine 的翻转算差值，而不是 +1 / -1：
                    // 重复点击时 mine 可能已经是目标值，那时计数不该再动。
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
      if (context?.previous !== undefined) {
        queryClient.setQueryData(["thread", threadId], context.previous);
      }
    },

    onSettled: () => {
      // 服务端是权威：拿到真实计数后覆盖乐观值。
      void queryClient.invalidateQueries({ queryKey: ["thread", threadId] });
    },
  });
}

/** 投票 / 改票。成功后整个详情失效：票数、我的选择、总票数都在同一个响应里。 */
export function useCastVote(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<PollPayload, unknown, string>({
    mutationFn: (optionId) => apiSend<PollPayload>("POST", `/api/threads/${threadId}/vote`, { optionId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["thread", threadId] });
    },
  });
}

export function useCreatePost(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<Post, unknown, { bodyHtml: string; replyToId?: string | null; quotePostId?: string | null }>({
    mutationFn: (input) => apiSend<Post>("POST", `/api/threads/${threadId}/posts`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["thread", threadId] });
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}

export function useUpdatePost(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<Post, unknown, { postId: string; bodyHtml: string }>({
    mutationFn: ({ postId, bodyHtml }) =>
      apiSend<Post>("PATCH", `/api/posts/${postId}`, { bodyHtml }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["thread", threadId] });
    },
  });
}

export function useDeletePost(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<void, unknown, { postId: string }>({
    mutationFn: ({ postId }) => apiSend<void>("DELETE", `/api/posts/${postId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["thread", threadId] });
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
      void queryClient.invalidateQueries({ queryKey: ["thread", threadId] });
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}

/**
 * 举报一个楼层（或整条主题）。
 *
 * 不做乐观更新，也不失效任何查询：举报的结果是「队列里多一条」，
 * 用户这边看不到任何变化，除了那句「已提交」。提前失效 ["thread"]
 * 只会让页面白闪一次。
 */
export function useCreateReport() {
  return useMutation<{ id: string }, unknown, { postId: string; reason: string; detail?: string }>({
    mutationFn: (input) => apiSend<{ id: string }>("POST", "/api/reports", input),
  });
}
