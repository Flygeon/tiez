import { useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { apiGet, apiSend } from "@/lib/api";
import type {
  CheckInResult,
  CurrencyTransactionsResponse,
  CurrencyWallet,
  RewardResult,
} from "@/lib/types";

/** 积分相关的查询与动作：钱包、流水、等级、打赏与后台货币行 */

/** 钱包。登录态变化由调用方用 enabled 控制，未登录也返回一份空钱包。 */
export function useWallet(enabled: boolean) {
  return useQuery<CurrencyWallet>({
    queryKey: ["currency-wallet"],
    queryFn: () => apiGet<CurrencyWallet>("/api/currency/wallet"),
    enabled,
    staleTime: 15_000,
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
      void queryClient.invalidateQueries({ queryKey: ["progression"] });
    },
  });
}

/** 打赏后失效钱包、流水、这层打赏列表与主题详情，否则打赏人看不到余额变化 */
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

/** 后台货币行比公开的多持有者人数：删一种货币前必须知道多少人的余额挂在上面 */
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

