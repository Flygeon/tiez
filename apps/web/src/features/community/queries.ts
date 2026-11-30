import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { apiGet, apiSend } from "@/lib/api";
import type {
  ActivityResponse,
  FollowTopicsResponse,
  LeaderboardRange,
  LeaderboardResponse,
  NotifyPrefsResponse,
  ShopCodeItem,
  ShopItem,
  ShopPurchaseInput,
  ShopPurchaseResponse,
  ShopResponse,
} from "@/lib/types";

/** 社区玩法的数据层：动态流、排行榜、商店、关注版块/标签、通知偏好、浏览器推送 */

export function useActivity(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ["activity"],
    enabled,
    queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
      apiGet<ActivityResponse>(
        `/api/activity${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ""}`,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: ActivityResponse) => last.nextBefore ?? undefined,
  });
}

export function useLeaderboard(range: LeaderboardRange) {
  return useQuery<LeaderboardResponse>({
    queryKey: ["leaderboard", range],
    queryFn: () => apiGet<LeaderboardResponse>(`/api/leaderboard?range=${range}`),
    staleTime: 5 * 60_000,
  });
}

export function useShop(enabled: boolean) {
  return useQuery<ShopResponse>({
    queryKey: ["shop"],
    queryFn: () => apiGet<ShopResponse>("/api/shop"),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function usePurchaseShopItem() {
  const queryClient = useQueryClient();
  return useMutation<ShopPurchaseResponse, Error, ShopPurchaseInput>({
    mutationFn: (input) => apiSend("POST", "/api/shop/purchase", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["currency-wallet"] });
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
      void queryClient.invalidateQueries({ queryKey: ["shop-codes"] });
    },
  });
}

export function useMyShopCodes(enabled: boolean) {
  return useQuery<{ codes: ShopCodeItem[] }>({
    queryKey: ["shop-codes"],
    queryFn: () => apiGet<{ codes: ShopCodeItem[] }>("/api/shop/codes"),
    enabled,
  });
}

/* ---------- 后台：商品增删改 ---------- */

export function useAdminShopItems(enabled: boolean) {
  return useQuery<{ items: ShopItem[] }>({
    queryKey: ["admin-shop-items"],
    queryFn: () => apiGet<{ items: ShopItem[] }>("/api/admin/shop/items"),
    enabled,
  });
}

export type ShopItemInput = Omit<ShopItem, "id">;

export function useSaveShopItem(id: string | null) {
  const queryClient = useQueryClient();
  return useMutation<ShopItem, Error, ShopItemInput>({
    mutationFn: (input) =>
      id
        ? apiSend("PATCH", `/api/admin/shop/items/${id}`, input)
        : apiSend("POST", "/api/admin/shop/items", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-shop-items"] });
      void queryClient.invalidateQueries({ queryKey: ["shop"] });
    },
  });
}

export function useDeleteShopItem() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: (id) => apiSend("DELETE", `/api/admin/shop/items/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-shop-items"] });
      void queryClient.invalidateQueries({ queryKey: ["shop"] });
    },
  });
}

export function useFollowTopics(enabled: boolean) {
  return useQuery<FollowTopicsResponse>({
    queryKey: ["follow-topics"],
    queryFn: () => apiGet<FollowTopicsResponse>("/api/follows/topics"),
    enabled,
  });
}

export function useToggleTopicFollow(kind: "boards" | "tags", slug: string) {
  const queryClient = useQueryClient();
  return useMutation<void, Error, boolean>({
    mutationFn: (next) =>
      apiSend(next ? "PUT" : "DELETE", `/api/${kind}/${encodeURIComponent(slug)}/follow`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["follow-topics"] }),
  });
}

export function useNotifyPrefs(enabled: boolean) {
  return useQuery<NotifyPrefsResponse>({
    queryKey: ["notify-prefs"],
    queryFn: () => apiGet<NotifyPrefsResponse>("/api/notifications/prefs"),
    enabled,
  });
}

export function useSaveNotifyPrefs() {
  const queryClient = useQueryClient();
  return useMutation<NotifyPrefsResponse, Error, NotifyPrefsResponse["prefs"]>({
    mutationFn: (prefs) => apiSend("PUT", "/api/notifications/prefs", { prefs }),
    onSuccess: (data) => queryClient.setQueryData(["notify-prefs"], data),
  });
}

/* ---------- 浏览器推送 ---------- */

export function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return registration ? registration.pushManager.getSubscription() : null;
}

export async function enablePush(): Promise<void> {
  const { publicKey } = await apiGet<{ publicKey: string | null }>("/api/push/key");
  if (!publicKey) throw new Error("站点还没有配置浏览器推送");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("浏览器没有授予通知权限");
  const registration = await navigator.serviceWorker.ready;
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      // 规范允许直接传 URL-safe base64 字符串，浏览器自己解码
      applicationServerKey: publicKey,
    }));
  await apiSend("PUT", "/api/push/subscription", subscription.toJSON());
}

export async function disablePush(): Promise<void> {
  const subscription = await currentPushSubscription();
  if (!subscription) return;
  await apiSend("DELETE", "/api/push/subscription", { endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}
