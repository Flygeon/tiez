import { useState, type FormEvent } from "react";
import {
  Badge,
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
import { useMutation } from "@tanstack/preact-query";
import { ApiError, apiSend } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import { usePublicConfig } from "@/features/search/queries";

/**
 * 改邮箱。
 *
 * 改完之后地址不会立刻变：得先点开新邮箱里那封信。中间这段时间这个账号
 * 仍然用旧地址登录，所以卡片上要同时显示「当前邮箱」与「待确认的新邮箱」，
 * 否则用户会以为自己刚才那一步没成功，反复重发。
 *
 * 有没有密码由服务端给的 hasPassword 决定：第三方登录建出来的账号没有密码，
 * 给它显示一个填不了的密码框只会让人以为自己忘了密码。
 */
export function EmailChangeCard() {
  const { user, setUser } = useSession();
  const { data: config } = usePublicConfig();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);

  const requestChange = useMutation<{ pendingEmail: string }, unknown, void>({
    mutationFn: () =>
      apiSend("POST", "/api/auth/email/change", {
        email: email.trim(),
        ...(user?.hasPassword ? { password } : {}),
      }),
    onSuccess: (data) => {
      if (user) setUser({ ...user, pendingEmail: data.pendingEmail });
      setSent(data.pendingEmail);
      setError(null);
      setEmail("");
      setPassword("");
    },
    onError: (caught) => {
      setSent(null);
      setError(caught instanceof ApiError ? caught.message : "网络请求失败");
    },
  });

  const cancelChange = useMutation<void, unknown, void>({
    mutationFn: () => apiSend("DELETE", "/api/auth/email/change"),
    onSuccess: () => {
      if (user) setUser({ ...user, pendingEmail: null });
      setSent(null);
      setError(null);
    },
    onError: (caught) => {
      setError(caught instanceof ApiError ? caught.message : "网络请求失败");
    },
  });

  /**
   * 「重新发送验证邮件」原来长在设置页的资料卡里，现在并到这张卡上：
   * 邮箱的三种状态（已验证 / 未验证 / 待确认）应当在一处看全，拆成两张卡
   * 只会让同一个东西有两个入口。
   */
  const resendVerification = useMutation<{ sent: true }, unknown, void>({
    mutationFn: () => apiSend("POST", "/api/auth/email/resend"),
    onSuccess: () => {
      setResent(true);
      setResendError(null);
    },
    onError: (caught) => {
      setResent(false);
      setResendError(caught instanceof ApiError ? caught.message : "网络请求失败");
    },
  });

  if (!user) return null;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    requestChange.mutate();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>邮箱</CardTitle>
      </CardHeader>
      <CardContent>
        {error ? (
          <Banner variant="destructive" title="没能修改邮箱">
            {error}
          </Banner>
        ) : null}
        {resendError ? (
          <Banner variant="destructive" title="没能发送">
            {resendError}
          </Banner>
        ) : null}
        {resent ? <Banner variant="success" title="验证邮件已发送" /> : null}
        {sent ? (
          <Banner variant="success" title="确认邮件已发送">
            {sent}
          </Banner>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-subtle-foreground">{user.email}</span>
          <Badge variant={user.emailVerified ? "success" : "warning"}>
            {user.emailVerified ? "已验证" : "未验证"}
          </Badge>
          {!user.emailVerified && config?.emailVerificationRequired ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => resendVerification.mutate()}
              disabled={resendVerification.isPending}
            >
              {resendVerification.isPending ? <Spinner className="size-4" /> : null}
              重新发送验证邮件
            </Button>
          ) : null}
        </div>

        {user.pendingEmail ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <span className="text-xs text-subtle-foreground">{user.pendingEmail}</span>
            <Badge variant="info">待确认</Badge>
            <Button
              variant="ghost"
              size="xs"
              className="ml-auto"
              disabled={cancelChange.isPending}
              onClick={() => cancelChange.mutate()}
            >
              {cancelChange.isPending ? <Spinner className="size-4" /> : null}
              取消
            </Button>
          </div>
        ) : null}

        <form className="mt-3 space-y-4" onSubmit={onSubmit} noValidate>
          <Field>
            <FieldLabel htmlFor="newEmail">新邮箱</FieldLabel>
            <Input
              id="newEmail"
              name="newEmail"
              type="email"
              autoComplete="email"
              value={email}
              onInput={(event) => setEmail((event.target as HTMLInputElement).value)}
            />
          </Field>
          {user.hasPassword ? (
            <Field>
              <FieldLabel htmlFor="emailChangePassword">当前密码</FieldLabel>
              <Input
                id="emailChangePassword"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onInput={(event) => setPassword((event.target as HTMLInputElement).value)}
              />
            </Field>
          ) : null}
          <Button type="submit" variant="primary" size="sm" disabled={requestChange.isPending}>
            {requestChange.isPending ? <Spinner className="size-4" /> : null}
            发送确认邮件
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
