import { useInfiniteQuery, useQuery } from "@tanstack/preact-query";
import { apiGet } from "@/lib/api";
import type {
  Board,
  BoardsResponse,
  PopularTag,
  PopularTagsResponse,
  TagInfo,
  TagInfoResponse,
  ThreadDetailResponse,
  ThreadFilter,
  ThreadListItem,
  ThreadPickResponse,
  ThreadPostsResponse,
  ThreadsResponse,
  ThreadSort,
} from "@/lib/types";

/** 屏幕组件不直接碰 fetch；queryKey 每段都必须是影响结果的项，漏一段会命中错键 */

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
  /** 标签 slug。给了就只列挂了该标签的主题。 */
  tag?: string;
  sort: ThreadSort;
  filter: ThreadFilter;
  limit?: number;
  /** 关掉请求：板块页等 slab 校验通过再发列表，避免同时渲染两个矛盾结论 */
  enabled?: boolean;
}

export function useThreads(params: ThreadListParams) {
  const limit = params.limit ?? 20;

  return useInfiniteQuery({
    // tag 必须进缓存键，少这一段切换标签后标签页会显示上一个标签的内容
    queryKey: [
      "threads",
      params.board ?? "all",
      params.tag ?? "all",
      params.sort,
      params.filter,
      limit,
    ],
    enabled: params.enabled ?? true,
    // pageParam 是上一页的 nextCursor；不能用 null，否则缓存键对不上、回退命不中第一页
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const search = new URLSearchParams();
      search.set("sort", params.sort);
      search.set("limit", String(limit));
      if (params.board) search.set("board", params.board);
      if (params.tag) search.set("tag", params.tag);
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

/**
 * 主题详情缓存的匹配条件。详情按路由参数缓存（/t/:number 下是楼号），而楼层卡、回复框、
 * 实时推送手里拿的是主题 UUID：只按 ["thread", uuid] 失效永远对不上，点赞、回帖后页面不刷新。
 * 所以按缓存里的 thread.id 比对，同时兼容直接用 UUID 打开的旧链接。
 */
export function threadDetailFilter(threadId: string) {
  return {
    queryKey: ["thread"],
    predicate: (query: { queryKey: readonly unknown[]; state: { data: unknown } }) =>
      query.queryKey[1] === threadId ||
      (query.state.data as ThreadDetailResponse | undefined)?.thread?.id === threadId,
  };
}

export function useThreadDetail(id: string | undefined) {
  return useQuery<ThreadDetailResponse>({
    queryKey: ["thread", id ?? ""],
    queryFn: () => apiGet<ThreadDetailResponse>(`/api/threads/${id}`),
    // id 缺失时不发请求；写成 enabled 而非组件内 if，才能保持 hooks 调用顺序一致
    enabled: Boolean(id),
  });
}

/** 热门：近 48 小时回复最多的主题，键以 threads 开头，读帖后随列表一起失效 */
export function useHotThreads(enabled = true) {
  return useQuery<ThreadPickResponse>({
    queryKey: ["threads", "hot"],
    queryFn: () => apiGet<ThreadPickResponse>("/api/threads/hot"),
    enabled,
    staleTime: 60_000,
  });
}

export function useRelatedThreads(threadId: string | undefined) {
  return useQuery<ThreadPickResponse>({
    queryKey: ["related", threadId ?? ""],
    queryFn: () => apiGet<ThreadPickResponse>(`/api/threads/${threadId}/related`),
    enabled: Boolean(threadId),
    staleTime: 5 * 60_000,
  });
}

export function fetchThreadPosts(
  id: string,
  options: { afterFloor?: number; limit?: number; authorOnly?: boolean; sort?: "asc" | "desc" } = {},
) {
  const search = new URLSearchParams();
  if (options.afterFloor !== undefined) search.set("afterFloor", String(options.afterFloor));
  if (options.limit !== undefined) search.set("limit", String(options.limit));
  if (options.authorOnly) search.set("authorOnly", "true");
  if (options.sort) search.set("sort", options.sort);
  const qs = search.toString();
  return apiGet<ThreadPostsResponse>(`/api/threads/${id}/posts${qs ? `?${qs}` : ""}`);
}

export function useBoard(slug: string | undefined) {
  return useQuery<Board>({
    queryKey: ["board", slug ?? ""],
    queryFn: () => apiGet<Board>(`/api/boards/${slug}`),
    enabled: Boolean(slug),
  });
}

/**
 * 输入框里的标签候选：按输入内容检索站点上已存在的标签。
 * 空串不发请求 —— 候选只在用户开始打字后才有意义，不该一进发帖页就拉一遍热门标签。
 */
export function useTagSuggestions(keyword: string) {
  const term = keyword.trim();
  return useQuery<PopularTag[]>({
    queryKey: ["tag-suggestions", term],
    queryFn: async () => {
      const data = await apiGet<PopularTagsResponse>(
        `/api/public/tags?q=${encodeURIComponent(term)}&limit=8`,
      );
      return data.tags;
    },
    enabled: term.length > 0,
    staleTime: 30_000,
  });
}

/** 标签名与列表分开取：名字不变，不该每切一次排序就重问一遍 */
export function useTagInfo(slug: string | undefined) {
  return useQuery<TagInfo>({
    queryKey: ["tag", slug ?? ""],
    queryFn: async () => {
      const data = await apiGet<TagInfoResponse>(
        `/api/public/tags/${encodeURIComponent(slug ?? "")}`,
      );
      return data.tag;
    },
    enabled: Boolean(slug),
    staleTime: 60_000,
  });
}
