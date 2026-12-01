import { useInfiniteQuery } from "@tanstack/preact-query";
import { apiGet } from "@/lib/api";
import type { SearchResponse, SearchSort } from "@/lib/types";

export interface SearchParams {
  q: string;
  board?: string;
  tag?: string;
  sort: SearchSort;
  author?: string;
  range?: string;
  solvedOnly?: boolean;
  enabled?: boolean;
}

export function useSearch(params: SearchParams) {
  return useInfiniteQuery({
    queryKey: ["search", params.q, params.board ?? "all", params.tag ?? "all", params.sort, params.author ?? "", params.range ?? "any", params.solvedOnly ? "solved" : "all"],
    enabled: (params.enabled ?? true) && params.q.trim().length > 0,
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const search = new URLSearchParams();
      search.set("q", params.q);
      search.set("sort", params.sort);
      if (params.board) search.set("board", params.board);
      if (params.tag) search.set("tag", params.tag);
      if (params.author) search.set("author", params.author);
      if (params.range) search.set("range", params.range);
      if (params.solvedOnly) search.set("solved", "1");
      if (pageParam) search.set("cursor", pageParam);
      return apiGet<SearchResponse>("/api/search?" + search.toString());
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: SearchResponse) => lastPage.nextCursor ?? undefined,
  });
}

export function flattenSearch(pages: SearchResponse[] | undefined) {
  if (!pages || pages.length === 0) return { results: [], users: [], hasMore: false };
  const results = pages.flatMap((page) => page.results);
  const users = pages[0]?.users ?? [];
  return { results, users, hasMore: pages[pages.length - 1]?.nextCursor != null };
}
