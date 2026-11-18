import { useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { apiGet, apiSend } from "@/lib/api";
import type {
  CheckInResult,
  CurrencyLevelResponse,
  CurrencyTransactionsResponse,
  CurrencyWallet,
  PostRewardsResponse,
  RewardResult,
} from "@/lib/types";

/**
 * 积分相关的查询与动作。
 *
 * 单独一个文件而不是塞进 features/search/queries.ts：那个文件已经管着
 * 搜索/通知/后台/条目四大摊子，再加入账本就彻底看不出边界了。
 */

/** 钱包。登录态变化由调用方用 enabled 控制，未登录也返回一份空钱包。 */
export function useWallet(enabled: boolean) {
  return useQuery<CurrencyWallet>({
    queryKey: ["currency-wallet"],
    queryFn: () => apiGet<CurrencyWallet>("/api/currency/wallet"),
    enabled,
    staleTime: 15_000,
  });
}

export function useCurrencyTransactions(enabled: boolean, offset: number) {
  return useQuery<CurrencyTransactionsResponse>({
    queryKey: ["currency-transactions", offset],
    queryFn: () =>
      apiGet<CurrencyTransactionsResponse>(
        `/api/currency/transactions?limit=20&offset=${offset}`,
      ),
    enabled,
  });
}

/** 签到。成功后钱与连续天数都变了，把钱包和流水一起失效。 */
export function useCheckIn() {
  const queryClient = useQueryClient();
  return useMutation<CheckInResult, unknown, void>({
    mutationFn: () => apiSend<CheckInResult>("POST", "/api/currency/check-in"),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["currency-wallet"] });
      void queryClient.invalidateQueries({ queryKey: ["currency-transactions"] });
    },
  });
}

/** 某人的积分等级。个人主页用，未登录也能查。 */
export function useCurrencyLevel(handle: string | undefined) {
  return useQuery<CurrencyLevelResponse>({
    queryKey: ["currency-level", handle ?? ""],
    queryFn: () => apiGet<CurrencyLevelResponse>(`/api/currency/levels/${handle!}`),
    enabled: Boolean(handle),
    staleTime: 60_000,
  });
}

/** 某一层的打赏记录。楼层下方展开时才会用到。 */
export function usePostRewards(postId: string, enabled: boolean) {
  return useQuery<PostRewardsResponse>({
    queryKey: ["post-rewards", postId],
    queryFn: () => apiGet<PostRewardsResponse>(`/api/posts/${postId}/rewards`),
    enabled,
  });
}

/**
 * 打赏。
 *
 * 成功后要让钱包、流水和这一层的打赏列表都更新：
 * 打赏人自己看不到「钱少了」才最让人怀疑系统吞了钱。
 */
export function useRewardPost(postId: string) {
  const queryClient = useQueryClient();
  return useMutation<RewardResult, unknown, { amount: number; message?: string }>({
    mutationFn: (input) => apiSend<RewardResult>("POST", "/api/posts/" + postId + "/reward", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["currency-wallet"] });
      void queryClient.invalidateQueries({ queryKey: ["currency-transactions"] });
      void queryClient.invalidateQueries({ queryKey: ["post-rewards", postId] });
      // 主题详情里带着每层的打赏列表，打赏完要重取一次才看得到。
      void queryClient.invalidateQueries({ queryKey: ["thread"] });
    },
  });
}
/* ---------- 管理后台：积分 ---------- */

/**
 * 后台的货币行：比公开的多出持有者人数与排序 ——
 * 删一种货币之前，必须知道有多少人的余额挂在上面。
 */
export interface AdminCurrencyItem {
  code: string;
  name: string;
  symbol: string | null;
  isActive: boolean;
  initialBalance: number;
  position: number;
  holders: number;
}

export interface AdminCurrencyInput {
  code: string;
  name: string;
  symbol?: string | null;
  initialBalance?: number;
  position?: number;
  isActive?: boolean;
}

export interface AdminTierItem {
  id: string;
  level: number;
  name: string;
  minEarned: number;
  color: string;
}

export function useAdminCurrencies(enabled: boolean) {
  return useQuery<{ currencies: AdminCurrencyItem[] }>({
    queryKey: ["admin-currencies"],
    queryFn: () => apiGet<{ currencies: AdminCurrencyItem[] }>("/api/admin/currency/currencies"),
    enabled,
  });
}

/** 新增与修改共用一条变更：code 为 null 表示新建。 */
export function useSaveCurrency(code: string | null) {
  const queryClient = useQueryClient();
  return useMutation<unknown, unknown, AdminCurrencyInput>({
    mutationFn: (input) =>
      code === null
        ? apiSend("POST", "/api/admin/currency/currencies", input)
        : apiSend("PATCH", "/api/admin/currency/currencies/" + code, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-currencies"] });
      void queryClient.invalidateQueries({ queryKey: ["currency-wallet"] });
      // 默认货币可能变，公开配置要重新取。
      void queryClient.invalidateQueries({ queryKey: ["public-config"] });
    },
  });
}

export function useDeleteCurrency() {
  const queryClient = useQueryClient();
  return useMutation<unknown, unknown, string>({
    mutationFn: (code) => apiSend("DELETE", "/api/admin/currency/currencies/" + code),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-currencies"] });
      void queryClient.invalidateQueries({ queryKey: ["public-config"] });
    },
  });
}

export function useAdminTiers(enabled: boolean) {
  return useQuery<{ tiers: AdminTierItem[] }>({
    queryKey: ["admin-tiers"],
    queryFn: () => apiGet<{ tiers: AdminTierItem[] }>("/api/admin/currency/levels"),
    enabled,
  });
}

export function useSaveTier(id: string | null) {
  const queryClient = useQueryClient();
  return useMutation<
    unknown,
    unknown,
    { level: number; name: string; minEarned: number; color?: string }
  >({
    mutationFn: (input) =>
      id === null
        ? apiSend("POST", "/api/admin/currency/levels", input)
        : apiSend("PATCH", "/api/admin/currency/levels/" + id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-tiers"] });
      // 改门槛会让所有人的等级变，个人页上的徽章也该重取。
      void queryClient.invalidateQueries({ queryKey: ["currency-level"] });
    },
  });
}

export function useDeleteTier() {
  const queryClient = useQueryClient();
  return useMutation<unknown, unknown, string>({
    mutationFn: (id) => apiSend("DELETE", "/api/admin/currency/levels/" + id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-tiers"] });
      void queryClient.invalidateQueries({ queryKey: ["currency-level"] });
    },
  });
}

/** 手动增减。金额带符号：正数发放、负数扣除。 */
export function useAdjustBalance() {
  const queryClient = useQueryClient();
  return useMutation<
    { balance: number },
    unknown,
    { userId: string; currencyCode: string; amount: number; reason?: string }
  >({
    mutationFn: (input) => apiSend("POST", "/api/admin/currency/adjust", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin currency transactions"] });
    },
  });
}

/** 全站流水：回答的是「最近发生了什么」，按某个人的明细在成员页看。 */
export function useAdminTransactions(enabled: boolean, offset: number) {
  return useQuery<CurrencyTransactionsResponse>({
    queryKey: ["admin currency transactions", offset],
    queryFn: () =>
      apiGet<CurrencyTransactionsResponse>(
        "/api/admin/currency/transactions?limit=20&offset=" + offset,
      ),
    enabled,
  });
}

