import { Button } from "@flygeon/design-system";
import { usePublicConfig } from "@/features/search/queries";

/**
 * 第三方授权入口。
 *
 * 必须是整页跳转（window.location），不能走站内路由：授权页在对方域名下，
 * preact-iso 的 route() 只管本站路径，换不掉地址栏也带不上对方的 state。
 */
export function startOAuth(providerId: string): void {
  window.location.href = `/api/auth/oauth/${providerId}/start`;
}

/**
 * 登录页上的第三方登录按钮。
 *
 * 配置为空时返回 null：没开这个功能就不该在登录表单下方留一块空白，
 * 那会让人以为页面没加载完。
 */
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
