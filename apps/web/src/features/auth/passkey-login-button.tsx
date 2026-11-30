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

/** 传 identifier 与留空走同一个接口：前者列该账号凭据，后者由浏览器挑设备上的钥匙 */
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
