import { useEffect, useState } from "react";
import { Banner, Button, Card, CardContent, CardHeader, CardTitle, Spinner } from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { ApiError, apiSend, resetCsrfToken } from "@/lib/api";
import { useSession } from "@/features/auth/session";

/**
 * 点改邮箱确认信里的链接就到了这里。
 *
 * 打开即提交，不再要求点一次「确认」：他刚才点的那个链接就是确认。
 * 确认成功会把这个账号的全部会话踢掉（旧邮箱可能已经在别人手里），
 * 所以本地登录态必须跟着清 —— 否则界面还显示着已登录，下一次点击才发现 401。
 */
export function ConfirmEmailScreen() {
  const { route, query } = useLocation();
  const token = query?.token ?? "";
  const { setUser } = useSession();

  const [state, setState] = useState<"pending" | "done" | "failed">(token ? "pending" : "failed");
  const [message, setMessage] = useState(token ? "" : "链接不完整，请重新打开邮件里的链接");

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    void (async () => {
      try {
        await apiSend<{ email: string }>("POST", "/api/auth/email/change/confirm", { token });
        if (cancelled) return;
        // 会话已经不在服务端了，CSRF 令牌也跟着作废。
        resetCsrfToken();
        setUser(null);
        setState("done");
      } catch (caught) {
        if (cancelled) return;
        setState("failed");
        setMessage(caught instanceof ApiError ? caught.message : "网络请求失败，请检查连接后重试");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, setUser]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 md:px-6 py-16 text-foreground">
      <div className="w-full max-w-md">
        <Card>
          <CardHeader>
            <CardTitle>确认新邮箱</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {state === "pending" ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner className="size-4" />
                <span>正在确认</span>
              </div>
            ) : state === "done" ? (
              <Banner variant="success" title="邮箱已更换" />
            ) : (
              <Banner variant="destructive" title="没能确认">
                {message}
              </Banner>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" size="sm" onClick={() => route("/login")}>
                去登录
              </Button>
              <Button variant="outline" size="sm" onClick={() => route("/")}>
                回首页
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
