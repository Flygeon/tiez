import { useState, type FormEvent } from "react";
import {
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  FieldError,
  FieldLabel,
  Input,
  Spinner,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { ApiError } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import { OAuthButtons } from "@/features/auth/oauth-buttons";
import { PasskeyLoginButton } from "@/features/auth/passkey-login-button";
import { usePublicConfig } from "@/features/search/queries";

/** 登录与注册共用一屏，错误分字段/整体/网络三类；未登录不套外壳，侧栏配额是空承诺 */

export interface LoginScreenProps {
  /** preact-iso 把 /login 与 /register 映射到同一组件时用 route 区分。 */
  mode?: "login" | "register";
}

export function LoginScreen({ mode = "login" }: LoginScreenProps) {
  const { login, register } = useSession();
  const { route, query } = useLocation();

  /** 服务端在对方域名下弹不了提示，只能带 oauth_error 跳回本站，认不出的码不显示 */
  const oauthErrorText =
    query?.oauth_error === "no_email"
      ? "这个第三方账号没有可用邮箱，无法登录"
      : query?.oauth_error === "account_deleted"
        ? "这个账号已被删除"
        : query?.oauth_error === "oauth_failed"
          ? "第三方登录没有完成，请重试"
          : null;
  const { data: config } = usePublicConfig();

  // 没拿到配置时按「开放」处理：猜成关闭会让刚部署完的人以为这里不给注册
  const registrationMode = config?.registrationMode ?? "open";

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [inviteCode, setInviteCode] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const isRegister = mode === "register";

  /** 只有 closed 挡表单：「仅限邀请」下用户是拿码进来的，藏了表单就没处填 */
  const blocked = isRegister && registrationMode === "closed";

  function errorOf(field: string): string | undefined {
    return fieldErrors[field];
  }

  // FormEvent 是 React 类型（运行时是原生 submit）：JSX 类型统一走 React 才与设计系统签名一致
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setFormError(null);
    setFieldErrors({});

    try {
      if (isRegister) {
        await register({
          handle,
          displayName,
          email,
          password,
          ...(inviteCode.trim() ? { inviteCode: inviteCode.trim() } : {}),
        });
      } else {
        await login(identifier, password);
      }
      // 回首页不走 history.back()：用户可能直接打开 /login，上一页是外部站点
      route("/");
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.fieldErrors.length > 0) {
          const next: Record<string, string> = {};
          for (const item of error.fieldErrors) next[item.field] = item.message;
          setFieldErrors(next);
        }
        // 字段错误已经逐条显示在输入框下面了，顶部再重复一遍是噪音。
        setFormError(error.fieldErrors.length > 0 ? null : error.message);
      } else {
        setFormError("网络请求失败，请检查连接后重试");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const siteTitle = config?.siteTitle ?? "Tiez";
  const logoUrl = config?.logoUrl ?? "";

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 md:px-6 py-16 text-foreground">
      <div className="w-full max-w-md">
        <a href="/" className="mb-6 flex items-center justify-center gap-2.5">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt=""
              aria-hidden
              className="size-8 shrink-0 rounded-sm object-contain"
            />
          ) : (
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-sm bg-primary font-mono text-sm font-bold text-primary-foreground"
            >
              {siteTitle.slice(0, 1).toUpperCase()}
            </span>
          )}
          <span className="text-base font-semibold tracking-tight">{siteTitle}</span>
        </a>
        <Card>
          <CardHeader>
            <CardTitle>{isRegister ? "注册" : "登录"}</CardTitle>
          </CardHeader>
          <CardContent>
            {blocked ? (
              <Banner
                variant="info"
                title={registrationMode === "closed" ? "本站已关闭注册" : "本站目前仅限邀请注册"}
              />
            ) : (
              <form onSubmit={onSubmit} className="space-y-4" noValidate>
              {oauthErrorText ? (
                <Banner variant="destructive" title="没能完成">
                  {oauthErrorText}
                </Banner>
              ) : null}

              {formError ? (
                <Banner variant="destructive" title="没能完成">
                  {formError}
                </Banner>
              ) : null}

              {isRegister ? (
                <>
                  <Field>
                    <FieldLabel htmlFor="handle">用户名</FieldLabel>
                    <Input
                      id="handle"
                      name="handle"
                      value={handle}
                      autoComplete="username"
                      placeholder="会出现在你的主页地址里"
                      onInput={(event) => setHandle((event.target as HTMLInputElement).value)}
                    />
                    {errorOf("handle") ? <FieldError>{errorOf("handle")}</FieldError> : null}
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="displayName">显示名</FieldLabel>
                    <Input
                      id="displayName"
                      name="displayName"
                      value={displayName}
                      autoComplete="nickname"
                      onInput={(event) => setDisplayName((event.target as HTMLInputElement).value)}
                    />
                    {errorOf("displayName") ? (
                      <FieldError>{errorOf("displayName")}</FieldError>
                    ) : null}
                  </Field>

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
                    {errorOf("email") ? <FieldError>{errorOf("email")}</FieldError> : null}
                  </Field>

                  {registrationMode === "invitation" ? (
                    <Field>
                      <FieldLabel htmlFor="inviteCode">邀请码</FieldLabel>
                      <Input
                        id="inviteCode"
                        name="inviteCode"
                        value={inviteCode}
                        autoComplete="off"
                        onInput={(event) =>
                          setInviteCode((event.target as HTMLInputElement).value)
                        }
                      />
                      {errorOf("inviteCode") ? (
                        <FieldError>{errorOf("inviteCode")}</FieldError>
                      ) : null}
                    </Field>
                  ) : null}
                </>
              ) : (
                <Field>
                  <FieldLabel htmlFor="identifier">用户名或邮箱</FieldLabel>
                  <Input
                    id="identifier"
                    name="identifier"
                    value={identifier}
                    autoComplete="username"
                    onInput={(event) =>
                      setIdentifier((event.target as HTMLInputElement).value)
                    }
                  />
                  {errorOf("identifier") ? (
                    <FieldError>{errorOf("identifier")}</FieldError>
                  ) : null}
                </Field>
              )}

              <Field>
                <FieldLabel htmlFor="password">密码</FieldLabel>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  value={password}
                  autoComplete={isRegister ? "new-password" : "current-password"}
                  onInput={(event) => setPassword((event.target as HTMLInputElement).value)}
                />
                {errorOf("password") ? <FieldError>{errorOf("password")}</FieldError> : null}
              </Field>

              <Button
                type="submit"
                variant="primary"
                size="md"
                className="w-full"
                disabled={submitting}
              >
                {submitting ? <Spinner className="size-4" /> : null}
                {isRegister ? "创建账号" : "登录"}
              </Button>
              </form>
            )}

            {blocked ? null : (
              <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4">
                <PasskeyLoginButton identifier={isRegister ? "" : identifier} />
                <OAuthButtons />
              </div>
            )}

            <p className="mt-4 text-center text-xs text-muted-foreground">
              {isRegister ? (
                <Button variant="link" size="xs" onClick={() => route("/login")}>
                  已经有账号了，去登录
                </Button>
              ) : config?.passwordResetEnabled ? (
                <Button variant="link" size="xs" onClick={() => route("/forgot-password")}>
                  忘记密码
                </Button>
              ) : null}
              {!isRegister && registrationMode !== "closed" ? (
                <Button variant="link" size="xs" onClick={() => route("/register")}>
                  还没有账号，去注册
                </Button>
              ) : null}
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
