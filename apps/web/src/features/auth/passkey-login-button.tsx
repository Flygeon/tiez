import { Banner, Button } from "@flygeon/design-system";
import { startAuthentication } from "@simplewebauthn/browser";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { useLocation } from "preact-iso";
import { ApiError, apiSend, resetCsrfToken } from "@/lib/api";
import type { AuthResponse } from "@/lib/types";
import { useSession } from "@/features/auth/session";

/**
 * 登录页上的通行密钥入口。
 *
 * 传 identifier 就是「我知道我是谁」这条路：服务端只列这个账号名下的凭据，
 * 浏览器直接把请求交给对应的认证器，用户只按一下指纹。留空则是无用户名登录，
 * 由浏览器列出这台设备上的所有钥匙让人挑 —— 两条路用的是同一个接口。
 *
 * 失败在这里就地显示，不跳页：登录失败最常见的原因是用户点了取消，
 * 把人送到另一个页面去看一句话，等于把一次尝试变成两次。
 */
export function PasskeyLoginButton({ identifier = "" }: { identifier?: string }) {
  const { setUser } = useSession();
  const { route } = useLocation();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (typeof window === "undefined" || typeof window.PublicKeyCredential === "undefined") {
    return null;
  }

  async function signIn(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const handle = identifier.trim();
      const { options } = await apiSend<{ options: PublicKeyCredentialRequestOptionsJSON }>(
        "POST",
        "/api/auth/passkey/login/options",
        handle.length > 0 ? { handle } : {},
      );
      const response: AuthenticationResponseJSON = await startAuthentication({
        optionsJSON: options,
      });

      const data = await apiSend<AuthResponse>("POST", "/api/auth/passkey/login/verify", {
        response,
      });

      // 登录换了一个会话，旧 CSRF 令牌绑在旧会话上，留着它下一次写请求必然 403。
      resetCsrfToken();
      setUser(data.user);
      route("/");
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
      } else if (caught instanceof Error && caught.name === "NotAllowedError") {
        setError("已取消");
      } else {
        setError("登录失败，请重试");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {error ? <Banner variant="destructive" title="没能登录">{error}</Banner> : null}
      <Button
        className="w-full"
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() => void signIn()}
      >
        <KeyRound />
        使用通行密钥登录
      </Button>
    </div>
  );
}
