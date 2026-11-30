import { Button } from "@flygeon/design-system";
import { usePublicConfig } from "@/features/search/queries";

/** 必须整页跳转：授权页在对方域名，route() 只管本站路径、带不上对方 state */
export function startOAuth(providerId: string): void {
  window.location.href = `/api/auth/oauth/${providerId}/start`;
}

/** 配置为空时返回 null，不在登录表单下方留一块空白 */
export function OAuthButtons() {
  const { data: config } = usePublicConfig();
  const providers = config?.oauthProviders ?? [];

  if (providers.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      {providers.map((provider) => (
        <Button
          key={provider.id}
          className="w-full"
          size="sm"
          variant="outline"
          onClick={() => startOAuth(provider.id)}
        >
          使用 {provider.name} 登录
        </Button>
      ))}
    </div>
  );
}
