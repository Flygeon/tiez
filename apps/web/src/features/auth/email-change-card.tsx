import { useState, type FormEvent } from "react";
import {
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldLabel,
  Input,
  Spinner,
} from "@flygeon/design-system";
import { useMutation } from "@tanstack/preact-query";
import { ApiError, apiSend } from "@/lib/api";
import { useSession } from "@/features/auth/session";

/** 当前在等哪一种验证码：验证自己的邮箱，还是确认要换上的新邮箱。 */
type CodeDialog = { mode: "verify" } | { mode: "change"; email: string };

/** 邮箱验证与换绑都走 6 位验证码：未验证时点「验证」发码到当前邮箱，换邮箱发码到新邮箱。 */
export function EmailChangeCard() {
  const { user, setUser } = useSession();

  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [dialog, setDialog] = useState<CodeDialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);

  const sendVerificationCode = useMutation<{ sent: true }, unknown, void>({
    mutationFn: () => apiSend("POST", "/api/auth/email/resend"),
    onSuccess: () => {
      setError(null);
      setCodeError(null);
      setCode("");
      setNotice("验证码已发送");
      setDialog({ mode: "verify" });
    },
    onError: (caught) => {
      setNotice(null);
      setError(caught instanceof ApiError ? caught.message : "网络请求失败");
    },
  });

  const requestChange = useMutation<{ pendingEmail?: string }, unknown, void>({
    mutationFn: () => apiSend("POST", "/api/auth/email/change", { email: email.trim() }),
    onSuccess: (data) => {
      const pending = data.pendingEmail ?? email.trim();
      if (user) setUser({ ...user, pendingEmail: pending });
      setError(null);
      setCodeError(null);
      setCode("");
      setNotice("验证码已发送到新邮箱");
      setDialog({ mode: "change", email: pending });
      setEmail("");
    },
    onError: (caught) => {
      setNotice(null);
      setError(caught instanceof ApiError ? caught.message : "网络请求失败");
    },
  });

  const confirmCode = useMutation<{ email?: string }, unknown, void>({
    mutationFn: () => {
      if (!dialog) throw new Error("没有待确认的验证码");
      if (dialog.mode === "verify") {
        return apiSend("POST", "/api/auth/email/verify", { code: code.trim() });
      }
      return apiSend("POST", "/api/auth/email/change/confirm", { code: code.trim() });
    },
    onSuccess: (data) => {
      if (user) {
        if (dialog?.mode === "verify") {
          setUser({ ...user, emailVerified: true });
        } else {
          setUser({
            ...user,
            email: data.email ?? user.email,
            emailVerified: true,
            pendingEmail: null,
          });
        }
      }
      setDialog(null);
      setCode("");
      setCodeError(null);
      setNotice(null);
      setError(null);
    },
    onError: (caught) => {
      setCodeError(caught instanceof ApiError ? caught.message : "网络请求失败");
    },
  });

  if (!user) return null;

  function onSubmitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    requestChange.mutate();
  }

  function onSubmitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    confirmCode.mutate();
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
        {notice ? <Banner variant="success" title={notice} /> : null}

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-subtle-foreground">{user.email ?? "未绑定"}</span>
          {user.email ? (
            <Badge variant={user.emailVerified ? "success" : "warning"}>
              {user.emailVerified ? "已验证" : "未验证"}
            </Badge>
          ) : null}
          {user.email && !user.emailVerified ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => sendVerificationCode.mutate()}
              disabled={sendVerificationCode.isPending}
            >
              {sendVerificationCode.isPending ? <Spinner className="size-4" /> : null}
              验证邮箱
            </Button>
          ) : null}
        </div>

        <form className="mt-3 space-y-4" onSubmit={onSubmitEmail} noValidate>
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
          <Button type="submit" variant="primary" size="sm" disabled={requestChange.isPending}>
            {requestChange.isPending ? <Spinner className="size-4" /> : null}
            {user.email ? "更换邮箱" : "绑定邮箱"}
          </Button>
        </form>

        <Dialog
          open={dialog !== null}
          onOpenChange={(open) => {
            if (open) return;
            setDialog(null);
            setCode("");
            setCodeError(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>输入验证码</DialogTitle>
            </DialogHeader>
            <form className="mt-4 space-y-4" onSubmit={onSubmitCode} noValidate>
              {codeError ? (
                <Banner variant="destructive" title="验证没通过">
                  {codeError}
                </Banner>
              ) : null}
              <Field>
                <FieldLabel htmlFor="emailCode">验证码</FieldLabel>
                <Input
                  id="emailCode"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onInput={(event) => setCode((event.target as HTMLInputElement).value)}
                />
              </Field>
              <DialogFooter>
                <Button type="submit" variant="primary" size="sm" disabled={confirmCode.isPending}>
                  {confirmCode.isPending ? <Spinner className="size-4" /> : null}
                  确认
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
