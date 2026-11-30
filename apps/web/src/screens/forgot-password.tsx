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

/** 服务端对有无该邮箱都回 202，前端不能区分，否则防枚举失效；此页也不套外壳 */
export function ForgotPasswordScreen() {
  const { route } = useLocation();

  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      await apiSend<{ ok: true }>("POST", "/api/auth/password/forgot", { email });
      setSent(true);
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
            <CardTitle>找回密码</CardTitle>
          </CardHeader>
          <CardContent>
            {sent ? (
              <>
                <Banner variant="success" title="如果这个邮箱注册过，重设链接已经发出" />
                <p className="mt-4 text-center text-xs text-muted-foreground">
                  <Button variant="link" size="xs" onClick={() => route("/login")}>
                    返回登录
                  </Button>
                </p>
              </>
            ) : (
              <form onSubmit={onSubmit} className="space-y-4" noValidate>
                {error ? (
                  <Banner variant="destructive" title="没能发送">
                    {error}
                  </Banner>
                ) : null}

                <Field>
                  <FieldLabel htmlFor="email">邮箱</FieldLabel>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    value={email}
                    autoComplete="email"
                    onInput={(event) => setEmail((event.target as HTMLInputElement).value)}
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
                  发送重设链接
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}