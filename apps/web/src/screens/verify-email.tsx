import { useEffect, useState } from "react";
import { Banner, Button, Card, CardContent, CardHeader, CardTitle, Spinner } from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { ApiError, apiSend } from "@/lib/api";

/**
 * 点邮件里的链接就到了这里。
 *
 * 打开即提交，不要求用户再点一次「确认」：他刚才点的那个链接就是确认。
 * 令牌只能用一次，所以第二次打开必然失败 —— 提示要指向「重新发送」，
 * 而不是让用户以为是浏览器出了问题。
 */
export function VerifyEmailScreen() {
  const { route, query } = useLocation();
  const token = query?.token ?? "";

  const [state, setState] = useState<"pending" | "done" | "failed">(token ? "pending" : "failed");
  const [message, setMessage] = useState(token ? "" : "链接不完整，请重新打开邮件里的链接");

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    void (async () => {
      try {
        await apiSend<{ verified: true }>("POST", "/api/auth/email/verify", { token });
        if (!cancelled) setState("done");
      } catch (caught) {
        if (cancelled) return;
        setState("failed");
        setMessage(caught instanceof ApiError ? caught.message : "网络请求失败，请检查连接后重试");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 md:px-6 py-16 text-foreground">
      <div className="w-full max-w-md">
        <Card>
          <CardHeader>
            <CardTitle>验证邮箱</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {state === "pending" ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner className="size-4" />
                <span>正在验证</span>
              </div>
            ) : state === "done" ? (
              <Banner variant="success" title="邮箱已验证" />
            ) : (
              <Banner variant="destructive" title="没能验证">
                {message}
              </Banner>
            )}

            <Button variant="outline" size="sm" onClick={() => route("/settings")}>
              去个人设置
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}