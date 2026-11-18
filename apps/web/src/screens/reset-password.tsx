import { useState, type FormEvent } from "react";
import {
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  FieldLabel,
  Input,
  Spinner,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { ApiError, apiSend } from "@/lib/api";

/**
 * 用邮件里的令牌设置新密码。
 *
 * 令牌来自查询串，所以这一屏可以匿名打开（另一台设备上登录不了，正是常见场景）。
 * 换完密码服务端会把所有会话踢掉 —— 这一点要写在提示里，
 * 否则用户会以为自己刚刚被陌生人登出了。
 */
export function ResetPasswordScreen() {
  const { route, query } = useLocation();
  const token = query?.token ?? "";

  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [revoked, setRevoked] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const data = await apiSend<{ revokedSessions: number }>("POST", "/api/auth/password/reset", {
        token,
        password,
      });
      setRevoked(data.revokedSessions);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "网络请求失败，请检查连接后重试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 md:px-6 py-16 text-foreground">
      <div className="w-full max-w-md">
        <Card>
          <CardHeader>
            <CardTitle>设置新密码</CardTitle>
          </CardHeader>
          <CardContent>
            {revoked !== null ? (
              <>
                <Banner variant="success" title="密码已重设">
                  {revoked > 0
                    ? "其它 " + revoked + " 个会话已被登出，请用新密码重新登录。"
                    : "请用新密码重新登录。"}
                </Banner>
                <p className="mt-4 text-center text-xs text-muted-foreground">
                  <Button variant="link" size="xs" onClick={() => route("/login")}>
                    去登录
                  </Button>
                </p>
              </>
            ) : !token ? (
              <Banner variant="destructive" title="链接不完整" />
            ) : (
              <form onSubmit={onSubmit} className="space-y-4" noValidate>
                {error ? (
                  <Banner variant="destructive" title="没能重设">
                    {error}
                  </Banner>
                ) : null}

                <Field>
                  <FieldLabel htmlFor="password">新密码</FieldLabel>
                  <Input
                    id="password"
                    name="password"
                    type="password"
                    value={password}
                    autoComplete="new-password"
                    onInput={(event) => setPassword((event.target as HTMLInputElement).value)}
                  />
                </Field>

                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  className="w-full"
                  disabled={submitting}
                >
                  {submitting ? <Spinner className="size-4" /> : null}
                  重设密码
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}