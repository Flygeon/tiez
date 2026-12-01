import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { apiGet, apiSend } from "@/lib/api";
import type { NotificationItem, NotificationsResponse, UnreadCountResponse } from "@/lib/types";

export function useNotifications(filter: "all" | "unread", enabled = true) {
  return useInfiniteQuery({
    queryKey: ["notifications", filter],
    enabled,
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const search = new URLSearchParams();
      search.set("filter", filter);
      search.set("limit", "20");
      if (pageParam) search.set("cursor", pageParam);
      return apiGet<NotificationsResponse>(`/api/notifications?${search.toString()}`);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: NotificationsResponse) => lastPage.nextCursor ?? undefined,
  });
}

export function flattenNotifications(pages: NotificationsResponse[] | undefined): {
  items: NotificationItem[];
  hasMore: boolean;
  unread: number;
} {
  if (!pages || pages.length === 0) return { items: [], hasMore: false, unread: 0 };
  return {
    items: pages.flatMap((page) => page.notifications),
    hasMore: pages[pages.length - 1]?.nextCursor != null,
    unread: pages[pages.length - 1]?.unread ?? 0,
  };
}

export function useUnreadCount(enabled: boolean, realtimeConnected = false) {
  return useQuery<UnreadCountResponse>({
    queryKey: ["unread-count"],
    queryFn: () => apiGet<UnreadCountResponse>("/api/notifications/unread-count"),
    enabled,
    refetchInterval: realtimeConnected ? false : 20_000,
    staleTime: realtimeConnected ? 60_000 : 10_000,
  });
}

export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation<{ updated: number; unread: number }, unknown, string[]>({
    mutationFn: (ids) => apiSend("POST", "/api/notifications/read", { ids }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-count"] });
    },
  });
}

export function useMarkAllRead() {
  const queryClient = useQueryClient();
  return useMutation<{ updated: number; unread: number }, unknown, void>({
    mutationFn: () => apiSend("POST", "/api/notifications/read-all"),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-count"] });
    },
  });
}
