import { useQuery } from "@tanstack/preact-query";
import { apiGet } from "@/lib/api";
import type {
  ActiveMembersResponse,
  PopularTagsResponse,
  SiteStats,
} from "@/lib/types";

/** 右栏三块都是公开只读且变化慢，staleTime 取 60 秒 */

const RAIL_STALE = 60_000;

export function useSiteStats() {
  return useQuery<SiteStats>({
    queryKey: ["public-stats"],
    queryFn: () => apiGet<SiteStats>("/api/public/stats"),
    staleTime: RAIL_STALE,
  });
}

export function usePopularTags(limit = 12) {
  return useQuery<PopularTagsResponse["tags"]>({
    queryKey: ["public-tags", limit],
    queryFn: async () => {
      const data = await apiGet<PopularTagsResponse>(`/api/public/tags?limit=${limit}`);
      return data.tags;
    },
    staleTime: RAIL_STALE,
  });
}

export function useActiveMembers(limit = 8) {
  return useQuery<ActiveMembersResponse["members"]>({
    queryKey: ["public-members", limit],
    queryFn: async () => {
      const data = await apiGet<ActiveMembersResponse>(`/api/public/members?limit=${limit}`);
      return data.members;
    },
    staleTime: RAIL_STALE,
  });
}
