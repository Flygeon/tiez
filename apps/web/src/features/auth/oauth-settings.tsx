import {
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  RelativeTime,
  Skeleton,
} from "@flygeon/design-system";
import { useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { ApiError, apiGet, apiSend } from "@/lib/api";
import type { OAuthAccountSummary } from "@/lib/types";
import { usePublicConfig } from "@/features/search/queries";
import { startOAuth } from "@/features/auth/oauth-buttons";

interface OAuthAccountsResponse {
  accounts: OAuthAccountSummary[];
}

const ACCOUNTS_KEY = ["oauth", "accounts"] as const;

/**
 * 已绑定的第三方账号。
 *
 * 「绑定」是给当前账号再加一把钥匙，所以按钮直接跳授权页、回来后落在设置页；
 * 「解绑」必须问服务端会不会把人锁在门外 —— 只用一个密码的账号，把最后一
 * 个第三方绑定删掉就再也进不来了，那一步的拒绝理由只能由服务端给。
 */
export function OAuthSettingsCard() {
  const { data: config } = usePublicConfig();
  const queryClient = useQueryClient();
  const providers = config?.oauthProviders ?? [];

  const accounts = useQuery({
    queryKey: ACCOUNTS_KEY,
    queryFn: ({ signal }) => apiGet<OAuthAccountsResponse>("/api/auth/oauth/accounts", signal),
    enabled: providers.length > 0,
  });

  const unlink = useMutation<void, unknown, string>({
    mutationFn: (provider) => apiSend<void>("DELETE", `/api/auth/oauth/accounts/${provider}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY });
    },
  });

  if (providers.length === 0) return null;

  const bound = accounts.data?.accounts ?? [];
  const boundIds = new Set(bound.map((account) => account.provider));
  const available = providers.filter((provider) => !boundIds.has(provider.id));

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>第三方登录</CardTitle>
      </CardHeader>
      <CardContent>
        {unlink.error ? (
          <Banner variant="destructive" title="没能解绑">
            {unlink.error instanceof ApiError ? unlink.error.message : "网络请求失败"}
          </Banner>
        ) : null}

        {accounts.isPending ? <Skeleton className="h-16 w-full" /> : null}

        {accounts.data && bound.length === 0 && available.length === 0 ? (
          <EmptyState title="没有可用的第三方登录" />
        ) : null}

        {bound.length > 0 ? (
          <ul className="divide-y divide-border">
            {bound.map((account) => (
              <li key={account.provider} className="flex flex-wrap items-center gap-2 py-3">
                <span className="text-sm">{account.name}</span>
                <RelativeTime value={account.createdAt} locale="zh-CN" />
                <Button
                  className="ml-auto"
                  variant="ghost"
                  size="xs"
                  disabled={unlink.isPending}
                  onClick={() => unlink.mutate(account.provider)}
                >
                  解绑
                </Button>
              </li>
            ))}
          </ul>
        ) : null}

        {available.length > 0 ? (
          <div className="flex flex-wrap gap-2 pt-3">
            {available.map((provider) => (
              <Button
                key={provider.id}
                variant="outline"
                size="sm"
                onClick={() => startOAuth(provider.id)}
              >
                绑定 {provider.name}
              </Button>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
