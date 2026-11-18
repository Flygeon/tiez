import { useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { apiGet, apiSend } from "@/lib/api";
import type {
  AdminTrustRulesResponse,
  TrustProgressResponse,
  TrustRuleGroup,
} from "@/lib/types";

/**
 * 信任等级的查询与动作。
 *
 * 单独一个文件：它和积分是两套东西（等级是身份、积分是账本），
 * 混进 features/currency/queries.ts 只会让人以为改等级会动余额。
 */

/** 我的进度：离下一档还差什么。未登录也返回 progress: null。 */
export function useTrustProgress(enabled: boolean) {
  return useQuery<TrustProgressResponse>({
    queryKey: ["trust-progress"],
    queryFn: () => apiGet<TrustProgressResponse>("/api/users/me/trust"),
    enabled,
    staleTime: 30_000,
  });
}

export function useAdminTrustRules(enabled: boolean) {
  return useQuery<AdminTrustRulesResponse>({
    queryKey: ["admin-trust-rules"],
    queryFn: () => apiGet<AdminTrustRulesResponse>("/api/admin/trust/rules"),
    enabled,
  });
}

export interface TrustRuleInput {
  level: number;
  name: string;
  groups: TrustRuleGroup[];
}

/**
 * 新增或修改一个等级。
 *
 * 等级序号不可改（它同时是别人条件里的引用目标），所以修改时只发 name 与 groups。
 */
export function useSaveTrustRule(level: number | null) {
  const queryClient = useQueryClient();
  return useMutation<unknown, unknown, TrustRuleInput>({
    mutationFn: (input) =>
      level === null
        ? apiSend("POST", "/api/admin/trust/rules", input)
        : apiSend("PATCH", `/api/admin/trust/rules/${level}`, {
            name: input.name,
            groups: input.groups,
          }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-trust-rules"] });
      void queryClient.invalidateQueries({ queryKey: ["trust-progress"] });
    },
  });
}

export function useDeleteTrustRule() {
  const queryClient = useQueryClient();
  return useMutation<unknown, unknown, number>({
    mutationFn: (level) => apiSend("DELETE", `/api/admin/trust/rules/${level}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-trust-rules"] });
    },
  });
}

/** 读帖上报：离开主题页时把停留秒数交上去。失败无所谓，不弹错。 */
export function reportThreadRead(threadId: string, seconds: number): Promise<void> {
  return apiSend("POST", `/api/threads/${threadId}/read`, { seconds }).then(() => undefined);
}
