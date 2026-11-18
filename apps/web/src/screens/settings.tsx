import { useState, type FormEvent } from "react";
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Field,
  FieldLabel,
  Input,
  RelativeTime,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Spinner,
  Textarea,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { useMutation } from "@tanstack/preact-query";
import { ApiError, apiSend, apiUpload } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import { EmailChangeCard } from "@/features/auth/email-change-card";
import { OAuthSettingsCard } from "@/features/auth/oauth-settings";
import { PasskeySettings } from "@/features/auth/passkey-settings";
import {
  useMyTitles,
  usePublicConfig,
  useRevokeOtherSessions,
  useRevokeSession,
  useSessions,
} from "@/features/search/queries";
import type { SessionUser } from "@/lib/types";

/**
 * 后台的格式枚举 → file input 的 accept。
 * 这里只用来提前过滤文件选择器，真正的判型在服务端按 magic bytes 做。
 */
const AVATAR_ACCEPT: Readonly<Record<string, string>> = {
  all: "image/png,image/jpeg,image/webp",
  "png-jpeg": "image/png,image/jpeg",
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

/**
 * 个人设置。
 *
 * 三块：资料（显示名 / 简介）、密码、登录设备。
 * 改密码与踢线都会让会话消失 —— 这一点必须在按钮旁说清楚，
 * 否则用户会以为自己被登出了。
 */

export function SettingsScreen() {
  const { user, isPending, setUser, logout } = useSession();
  const { route } = useLocation();

  const { data: config } = usePublicConfig();
  // 用户名能不能改由站点设置决定；开关没打开时这行只是展示，不进提交体。
  const handleChangeEnabled = config?.handleChangeEnabled ?? false;

  const [handle, setHandle] = useState(user?.handle ?? "");
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [bio, setBio] = useState(user?.bio ?? "");
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);

  // 头像外链的草稿。只有用户真的改过才随「保存资料」提交，免得把站内上传路径写进外链字段。
  const [avatarUrl, setAvatarUrl] = useState(
    user?.avatarUrl && /^https?:/i.test(user.avatarUrl) ? user.avatarUrl : "",
  );
  const [avatarDirty, setAvatarDirty] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  // 头衔选择：空串表示「这次没动过」，展示值退回当前头衔或 auto。
  const [titleChoice, setTitleChoice] = useState("");
  const titles = useMyTitles(Boolean(user));
  const selectedTitle = titleChoice || (user?.title?.id ?? "auto");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordDone, setPasswordDone] = useState<number | null>(null);
  // 无密码账号（第三方登录建号）第一次设密码，与「改密码」是两条不同的路径：
  // 后者要校验当前密码，前者没有当前密码可校验，靠登录态 + 邮箱已验证兜底。
  const [passwordSet, setPasswordSet] = useState(false);

  const [deviceError, setDeviceError] = useState<string | null>(null);
  const sessions = useSessions(Boolean(user));
  const revokeSession = useRevokeSession();
  const revokeOthers = useRevokeOtherSessions();

  const saveProfile = useMutation<{ user: SessionUser }, unknown, void>({
    mutationFn: () => {
      const currentTitleId = user?.title?.id ?? null;
      const nextTitleId = selectedTitle === "auto" ? null : selectedTitle;
      return apiSend("PATCH", "/api/users/me", {
        displayName,
        bio,
        ...(avatarDirty ? { avatarUrl: avatarUrl.trim() } : {}),
        ...(handleChangeEnabled && handle !== user?.handle ? { handle } : {}),
        ...(nextTitleId !== currentTitleId ? { titleId: nextTitleId } : {}),
      });
    },
    onSuccess: (data) => {
      setUser(data.user);
      setAvatarDirty(false);
      setProfileSaved(true);
      setProfileError(null);
    },
    onError: (error) => {
      setProfileSaved(false);
      setProfileError(error instanceof ApiError ? error.message : "网络请求失败");
    },
  });

  const uploadAvatar = useMutation<{ url: string; maxBytes: number }, unknown, File>({
    mutationFn: (file) => apiUpload<{ url: string; maxBytes: number }>("/api/uploads/avatar", file),
    onSuccess: (data) => {
      if (!user) return;
      setAvatarError(null);
      setAvatarDirty(false);
      setAvatarUrl("");
      setUser({ ...user, avatarUrl: data.url });
    },
    onError: (error) => {
      setAvatarError(error instanceof ApiError ? error.message : "网络请求失败");
    },
  });

  const removeAvatar = useMutation<{ user: SessionUser }, unknown, void>({
    mutationFn: () => apiSend("PATCH", "/api/users/me", { avatarUrl: null }),
    onSuccess: (data) => {
      setAvatarError(null);
      setAvatarDirty(false);
      setAvatarUrl("");
      setUser(data.user);
    },
    onError: (error) => {
      setAvatarError(error instanceof ApiError ? error.message : "网络请求失败");
    },
  });

  const changePassword = useMutation<
    { revokedSessions: number },
    unknown,
    void
  >({
    mutationFn: () => apiSend("PUT", "/api/users/me/password", { currentPassword, newPassword }),
    onSuccess: (data) => {
      setPasswordDone(data.revokedSessions);
      setPasswordError(null);
      setCurrentPassword("");
      setNewPassword("");
    },
    onError: (error) => {
      setPasswordDone(null);
      setPasswordError(error instanceof ApiError ? error.message : "网络请求失败");
    },
  });

  const setPassword = useMutation<{ revokedSessions?: number }, unknown, void>({
    mutationFn: () => apiSend("POST", "/api/auth/password/set", { newPassword }),
    onSuccess: () => {
      setPasswordSet(true);
      setPasswordError(null);
      setNewPassword("");
      if (user) setUser({ ...user, hasPassword: true });
    },
    onError: (error) => {
      setPasswordSet(false);
      setPasswordError(error instanceof ApiError ? error.message : "网络请求失败");
    },
  });

  if (isPending) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-4 h-40 w-full" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Banner
          variant="info"
          title="设置需要先登录"
          action={
            <Button variant="primary" size="sm" onClick={() => route("/login")}>
              去登录
            </Button>
          }
        />
      </div>
    );
  }

  function onAvatarPick(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    const maxBytes = (config?.avatarMaxSizeKb ?? 512) * 1024;
    if (file.size > maxBytes) {
      setAvatarError(`头像不能超过 ${Math.round(maxBytes / 1024)} KB`);
      input.value = "";
      return;
    }
    setAvatarError(null);
    uploadAvatar.mutate(file);
    input.value = "";
  }

  function onProfileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    saveProfile.mutate();
  }

  function onPasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    changePassword.mutate();
  }

  function onSetPasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPassword.mutate();
  }

  function kickDevice(id: string) {
    setDeviceError(null);
    revokeSession.mutate(
      { id },
      {
        // 踢掉的是自己当前这条：服务端已清 cookie，本地登录态也要跟着清，
        // 否则界面还显示着头像，下一次点击才发现 401。
        onSuccess: (data) => {
          if (data.current) void logout();
        },
        onError: (e) => setDeviceError(e instanceof ApiError ? e.message : "网络请求失败"),
      },
    );
  }

  function kickOthers() {
    setDeviceError(null);
    revokeOthers.mutate(undefined, {
      onError: (e) => setDeviceError(e instanceof ApiError ? e.message : "网络请求失败"),
    });
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 md:px-6 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">设置</h1>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>资料</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-4 flex items-center gap-3">
            <Avatar
              name={user.displayName}
              src={user.avatarUrl ?? undefined}
              size="lg"
              tone="primary"
            />
            <div className="min-w-0">
              {handleChangeEnabled ? null : (
                <>
                  <p className="font-mono text-xs text-subtle-foreground">@{user.handle}</p>
                  <p className="text-2xs text-muted-foreground">
                    用户名不可修改：它出现在 URL 与 @提及里。
                  </p>
                </>
              )}
            </div>
          </div>

          {profileError ? <Banner variant="destructive" title="没能保存">{profileError}</Banner> : null}
          {avatarError ? (
            <Banner variant="destructive" title="头像没能更新">
              {avatarError}
            </Banner>
          ) : null}
          {profileSaved ? (
            <Banner variant="success" title="已保存" />
          ) : null}

          <form className="mt-3 space-y-4" onSubmit={onProfileSubmit} noValidate>
            {handleChangeEnabled ? (
              <Field>
                <FieldLabel htmlFor="handle">用户名</FieldLabel>
                <Input
                  id="handle"
                  name="handle"
                  value={handle}
                  onInput={(event) => setHandle((event.target as HTMLInputElement).value)}
                />
              </Field>
            ) : null}
            <Field>
              <FieldLabel htmlFor="avatar">头像</FieldLabel>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="avatar"
                  name="avatar"
                  type="file"
                  accept={AVATAR_ACCEPT[config?.avatarFormats ?? "all"]}
                  onChange={(event) => onAvatarPick(event.target as HTMLInputElement)}
                  disabled={uploadAvatar.isPending}
                />
                {uploadAvatar.isPending ? <Spinner className="size-4" /> : null}
                {user.avatarUrl ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => removeAvatar.mutate()}
                    disabled={removeAvatar.isPending}
                  >
                    {removeAvatar.isPending ? <Spinner className="size-4" /> : null}
                    移除头像
                  </Button>
                ) : null}
              </div>
            </Field>
            {config?.avatarAllowExternal ? (
              <Field>
                <FieldLabel htmlFor="avatarUrl">头像外链</FieldLabel>
                <Input
                  id="avatarUrl"
                  name="avatarUrl"
                  value={avatarUrl}
                  onInput={(event) => {
                    setAvatarUrl((event.target as HTMLInputElement).value);
                    setAvatarDirty(true);
                  }}
                />
              </Field>
            ) : null}
            <Field>
              <FieldLabel htmlFor="displayName">显示名</FieldLabel>
              <Input
                id="displayName"
                name="displayName"
                value={displayName}
                onInput={(event) => setDisplayName((event.target as HTMLInputElement).value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="title">头衔</FieldLabel>
              <Select value={selectedTitle} onValueChange={setTitleChoice}>
                <SelectTrigger id="title" aria-label="头衔">
                  <SelectValue placeholder="自动" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">自动（按活跃度）</SelectItem>
                  {(titles.data?.available ?? []).map((title) => (
                    <SelectItem key={title.id} value={title.id}>
                      {title.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="bio">简介</FieldLabel>
              <Textarea
                id="bio"
                name="bio"
                rows={3}
                value={bio}
                onInput={(event) => setBio((event.target as HTMLTextAreaElement).value)}
              />

            </Field>
            <Button type="submit" variant="primary" size="sm" disabled={saveProfile.isPending}>
              {saveProfile.isPending ? <Spinner className="size-4" /> : null}
              保存资料
            </Button>
          </form>

        </CardContent>
      </Card>

      <div className="mt-4">
        <EmailChangeCard />
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>密码</CardTitle>
        </CardHeader>
        <CardContent>
          {passwordError ? (
            <Banner variant="destructive" title="没能修改">{passwordError}</Banner>
          ) : null}
          {passwordDone !== null ? (
            <Banner variant="success" title="密码已修改">
              {passwordDone > 0
                ? `其它 ${passwordDone} 个会话已被登出，你需要在那几台设备上重新登录。`
                : "当前只有这一个会话，没有被登出的设备。"}
            </Banner>
          ) : null}

          {passwordSet ? <Banner variant="success" title="密码已设置" /> : null}

          {user.hasPassword ? (
            <form className="mt-3 space-y-4" onSubmit={onPasswordSubmit} noValidate>
              <Field>
                <FieldLabel htmlFor="currentPassword">当前密码</FieldLabel>
                <Input
                  id="currentPassword"
                  name="currentPassword"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onInput={(event) => setCurrentPassword((event.target as HTMLInputElement).value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="newPassword">新密码</FieldLabel>
                <Input
                  id="newPassword"
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onInput={(event) => setNewPassword((event.target as HTMLInputElement).value)}
                />
              </Field>
              <Button type="submit" variant="primary" size="sm" disabled={changePassword.isPending}>
                {changePassword.isPending ? <Spinner className="size-4" /> : null}
                修改密码
              </Button>
            </form>
          ) : (
            <form className="mt-3 space-y-4" onSubmit={onSetPasswordSubmit} noValidate>
              <Field>
                <FieldLabel htmlFor="newPassword">新密码</FieldLabel>
                <Input
                  id="newPassword"
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onInput={(event) => setNewPassword((event.target as HTMLInputElement).value)}
                />
              </Field>
              <Button type="submit" variant="primary" size="sm" disabled={setPassword.isPending}>
                {setPassword.isPending ? <Spinner className="size-4" /> : null}
                设置密码
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <PasskeySettings />

      <OAuthSettingsCard />

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>登录设备</CardTitle>
        </CardHeader>
        <CardContent>
          {deviceError ? (
            <Banner variant="destructive" title="没能退出">{deviceError}</Banner>
          ) : null}

          {sessions.isPending ? <Skeleton className="h-20 w-full" /> : null}

          {sessions.data && sessions.data.sessions.length === 0 ? (
            <EmptyState title="没有登录设备" />
          ) : null}

          {sessions.data && sessions.data.sessions.length > 0 ? (
            <ul className="divide-y divide-border">
              {sessions.data.sessions.map((device) => (
                <li key={device.id} className="flex flex-wrap items-center gap-2 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm">{device.userAgent ?? "未知设备"}</p>
                    <p className="font-mono text-2xs text-subtle-foreground">
                      {device.ipAddress ?? "未知 IP"} ·{" "}
                      <RelativeTime value={device.createdAt} locale="zh-CN" />
                    </p>
                  </div>
                  {device.current ? (
                    <Badge variant="primary" size="sm">当前设备</Badge>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="xs"
                    className="ml-auto"
                    disabled={revokeSession.isPending}
                    onClick={() => kickDevice(device.id)}
                  >
                    {device.current ? "退出登录" : "退出该设备"}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}

          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            disabled={revokeOthers.isPending || (sessions.data?.sessions.length ?? 0) < 2}
            onClick={kickOthers}
          >
            退出其它所有设备
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}