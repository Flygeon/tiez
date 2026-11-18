import {
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  RelativeTime,
  Skeleton,
} from "@flygeon/design-system";
import { useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { startRegistration } from "@simplewebauthn/browser";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import { Ellipsis, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ApiError, apiGet, apiSend } from "@/lib/api";
import type { PasskeySummary } from "@/lib/types";

/**
 * 通行密钥管理。
 *
 * 注册分两步是 WebAuthn 的规定，不是我们的选择：服务端先发一份带挑战的
 * options，浏览器把它交给认证器（指纹/面容/安全密钥）签名，签完再把结果
 * 交回服务端校验。挑战落库核销，所以中间那一步不能被跳过一个再补。
 *
 * 浏览器不支持时整块不渲染：留一个永远点不出结果的按钮，比没有更糟。
 */

const PASSKEYS_KEY = ["auth", "passkeys"] as const;

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.name === "NotAllowedError") return "已取消";
  return "操作失败，请重试";
}

export function PasskeySettings() {
  const queryClient = useQueryClient();
  const [renaming, setRenaming] = useState<PasskeySummary | null>(null);
  const [removing, setRemoving] = useState<PasskeySummary | null>(null);
  const [draftName, setDraftName] = useState("");

  const passkeys = useQuery({
    queryKey: PASSKEYS_KEY,
    queryFn: ({ signal }) => apiGet<PasskeySummary[]>("/api/auth/passkeys", signal),
  });

  const add = useMutation({
    mutationFn: async () => {
      const { options } = await apiSend<{ options: PublicKeyCredentialCreationOptionsJSON }>(
        "POST",
        "/api/auth/passkey/register/options",
      );
      const response: RegistrationResponseJSON = await startRegistration({ optionsJSON: options });
      return apiSend<{ passkey: PasskeySummary }>(
        "POST",
        "/api/auth/passkey/register/verify",
        { response },
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: PASSKEYS_KEY });
    },
  });

  const rename = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      apiSend<PasskeySummary>("PATCH", `/api/auth/passkeys/${id}`, { name }),
    onSuccess: () => {
      setRenaming(null);
      void queryClient.invalidateQueries({ queryKey: PASSKEYS_KEY });
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiSend<void>("DELETE", `/api/auth/passkeys/${id}`),
    onSuccess: () => {
      setRemoving(null);
      void queryClient.invalidateQueries({ queryKey: PASSKEYS_KEY });
    },
  });

  // SSR 与老浏览器都没有 PublicKeyCredential：这一块整体不存在，而不是显示成灰色。
  if (typeof window === "undefined" || typeof window.PublicKeyCredential === "undefined") {
    return null;
  }

  const items = passkeys.data ?? [];
  const failure = add.error ?? rename.error ?? remove.error;

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>通行密钥</CardTitle>
      </CardHeader>
      <CardContent>
        {failure ? (
          <Banner variant="destructive" title="操作失败">
            {errorText(failure)}
          </Banner>
        ) : null}

        {passkeys.isPending ? <Skeleton className="h-16 w-full" /> : null}

        {passkeys.data && items.length === 0 ? <EmptyState title="还没有通行密钥" /> : null}

        {items.length > 0 ? (
          <ul className="divide-y divide-border">
            {items.map((passkey) => (
              <li key={passkey.id} className="flex flex-wrap items-center gap-2 py-3">
                <span className="text-sm">{passkey.name}</span>
                {passkey.backedUp ? <Badge variant="success">已同步</Badge> : null}
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <RelativeTime value={passkey.createdAt} locale="zh-CN" />
                  {passkey.lastUsedAt ? (
                    <>
                      <span aria-hidden>·</span>
                      <RelativeTime value={passkey.lastUsedAt} locale="zh-CN" />
                    </>
                  ) : null}
                </span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      className="ml-auto"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="通行密钥操作"
                    >
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => {
                        setDraftName(passkey.name);
                        setRenaming(passkey);
                      }}
                    >
                      <Pencil />
                      重命名
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setRemoving(passkey)}>
                      <Trash2 />
                      删除
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="flex justify-end pt-3">
          <Button variant="outline" size="sm" disabled={add.isPending} onClick={() => add.mutate()}>
            <Plus />
            添加通行密钥
          </Button>
        </div>

        <Dialog
          open={renaming !== null}
          onOpenChange={(open) => {
            if (!open) setRenaming(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>重命名通行密钥</DialogTitle>
            </DialogHeader>
            <Input
              value={draftName}
              maxLength={64}
              onInput={(event) => setDraftName(event.currentTarget.value)}
            />
            <DialogFooter>
              <Button variant="ghost" onClick={() => setRenaming(null)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={rename.isPending || draftName.trim().length === 0}
                onClick={() => {
                  if (!renaming) return;
                  rename.mutate({ id: renaming.id, name: draftName.trim() });
                }}
              >
                保存
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <ConfirmDialog
          open={removing !== null}
          onOpenChange={(open) => {
            if (!open) setRemoving(null);
          }}
          title="删除通行密钥"
          description={removing ? `删除后「${removing.name}」不能再用于登录。` : undefined}
          confirmLabel="删除"
          tone="destructive"
          loading={remove.isPending}
          onConfirm={() => {
            if (removing) remove.mutate(removing.id);
          }}
        />
      </CardContent>
    </Card>
  );
}
