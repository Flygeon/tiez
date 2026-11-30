import { useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { apiGet, apiSend } from "@/lib/api";
import type {
  AdminTrustRulesResponse,
  TrustLevelLimits,
  TrustRuleGroup,
} from "@/lib/types";

/** 信任等级与积分是两套东西（等级是身份、积分是账本），混在一处会让人以为改等级动余额 */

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
  description?: string;
  minPoints: number;
  limits: TrustLevelLimits;
  groups?: TrustRuleGroup[];
}

/** 等级序号不可改（它是别人条件里的引用目标），修改时只发可编辑字段 */
export function useSaveTrustRule(level: number | null) {
  const queryClient = useQueryClient();
  return useMutation<unknown, unknown, TrustRuleInput>({
    mutationFn: (input) =>
      level === null
        ? apiSend("POST", "/api/admin/trust/rules", input)
        : apiSend("PATCH", `/api/admin/trust/rules/${level}`, {
            name: input.name,
            description: input.description,
            minPoints: input.minPoints,
            limits: input.limits,
          }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-trust-rules"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-progression"] });
      void queryClient.invalidateQueries({ queryKey: ["progression-matrix"] });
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
export function reportThreadRead(threadId: string, seconds: number, floor: number): Promise<void> {
  return apiSend("POST", `/api/threads/${threadId}/read`, { seconds, floor }).then(() => undefined);
}
