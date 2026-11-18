import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { apiGet, apiSend } from "@/lib/api";
import type {
  Board,
  BoardsResponse,
  ThreadDetailResponse,
  ThreadFilter,
  ThreadListItem,
  ThreadPatchResponse,
  ThreadsResponse,
  ThreadSort,
} from "@/lib/types";

/**
 * 数据获取集中在这里，屏幕组件不直接碰 fetch。
 *
 * queryKey 的每一段都必须是「影响结果的东西」：排序、筛选、板块、页大小。
 * 漏掉一段的后果是切了排序以后界面还是旧数据 —— 缓存命中了错误的键，
 * 而且看起来像是接口没生效。
 */

export function useBoards() {
  return useQuery<Board[]>({
    queryKey: ["boards"],
    queryFn: async () => {
      const data = await apiGet<BoardsResponse>("/api/boards");
      return data.boards;
    },
    // 板块列表几乎不变，但也不能永久缓存：新板块创建后用户刷新应该看得到。
    staleTime: 5 * 60_000,
  });
}

export interface ThreadListParams {
  board?: string;
  sort: ThreadSort;
  filter: ThreadFilter;
  limit?: number;
  /**
   * 关掉请求。板块页用它来等 slab 校验通过 ——
   * 板块不存在时不该再发一次列表请求，否则会同时渲染
   * 「板块不存在」和「这个板块还没有主题」，看起来像两个矛盾的事实。
   */
  enabled?: boolean;
}

export function useThreads(params: ThreadListParams) {
  const limit = params.limit ?? 20;

  return useInfiniteQuery({
    queryKey: ["threads", params.board ?? "all", params.sort, params.filter, limit],
    enabled: params.enabled ?? true,
    // pageParam 是上一页返回的 nextCursor；第一页是 undefined。
    // 这里不能写 null 当空值 —— 序列化后一个是有 key、一个是 key 为 null，
    // 缓存键会对不上，回退时命中不到第一页。
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const search = new URLSearchParams();
      search.set("sort", params.sort);
      search.set("limit", String(limit));
      if (params.board) search.set("board", params.board);
      if (params.filter !== "all") search.set("filter", params.filter);
      if (pageParam) search.set("cursor", pageParam);

      return apiGet<ThreadsResponse>(`/api/threads?${search.toString()}`);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: ThreadsResponse) => lastPage.nextCursor ?? undefined,
  });
}

/** 把分页结果摊平成一条列表，同时保留「有没有下一页」。 */
export function flattenThreads(
  pages: ThreadsResponse[] | undefined,
): { threads: ThreadListItem[]; hasMore: boolean } {
  if (!pages || pages.length === 0) return { threads: [], hasMore: false };
  const threads: ThreadListItem[] = [];
  for (const page of pages) threads.push(...page.threads);
  return { threads, hasMore: pages[pages.length - 1]?.nextCursor !== null };
}

export function useThreadDetail(id: string | undefined) {
  return useQuery<ThreadDetailResponse>({
    queryKey: ["thread", id ?? ""],
    queryFn: () => apiGet<ThreadDetailResponse>(`/api/threads/${id}`),
    // id 缺失时不发请求。写成 enabled 而不是在组件里 if 判断，
    // 是为了让 hooks 的调用顺序在所有渲染路径上一致。
    enabled: Boolean(id),
  });
}

/**
 * 改标题 / 标签。
 *
 * 成功后失效主题详情与主题列表：标题变了，列表里那一条也得跟着变，
 * 而列表的缓存键按排序与筛选分了好几份，只能按前缀整体失效。
 */
export function usePatchThread(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<
    ThreadPatchResponse,
    unknown,
    { title?: string; tags?: string[] }
  >({
    mutationFn: (input) => apiSend("PATCH", `/api/threads/${threadId}`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["thread", threadId] });
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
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

export function useBoard(slug: string | undefined) {
  return useQuery<Board>({
    queryKey: ["board", slug ?? ""],
    queryFn: () => apiGet<Board>(`/api/boards/${slug}`),
    enabled: Boolean(slug),
  });
}
