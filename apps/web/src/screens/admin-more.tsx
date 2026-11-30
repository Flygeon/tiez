import { useState } from "react";
import {
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  FieldLabel,
  Input,
  RelativeTime,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@flygeon/design-system";
import { ApiError } from "@/lib/api";
import {
  useAdminInvitations,
  useAuditOverview,
  useCreateInvitation,
  usePruneAudit,
  useRevokeInvitation,
} from "@/features/search/queries";
import type {
  InvitationItem,
  InvitationStatus,
} from "@/lib/types";

/** 后台的「准入」与「审计」两块：邀请码、审计日志。 */

const INVITATION_STATUS_LABEL: Record<InvitationStatus, string> = {
  active: "可用",
  revoked: "已作废",
  expired: "已过期",
  used_up: "已用完",
};

const INVITATION_STATUS_VARIANT: Record<InvitationStatus, "success" | "neutral" | "warning" | "outline"> = {
  active: "success",
  revoked: "neutral",
  expired: "warning",
  used_up: "outline",
};

export function InvitationsPanel() {
  const query = useAdminInvitations(true);
  const createInvitation = useCreateInvitation();
  const revokeInvitation = useRevokeInvitation();

  const [creating, setCreating] = useState(false);
  const [note, setNote] = useState("");
  const [maxUses, setMaxUses] = useState("1");
  const [expiresInDays, setExpiresInDays] = useState("");
  const [createdCode, setCreatedCode] = useState<string | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<InvitationItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  function submit() {
    setError(null);
    const payload: { note?: string; maxUses?: number; expiresInDays?: number | null } = {};
    if (note.trim()) payload.note = note.trim();
    payload.maxUses = Number(maxUses || "1");
    payload.expiresInDays = expiresInDays.trim() ? Number(expiresInDays) : null;
    createInvitation.mutate(payload, {
      onSuccess: (data) => {
        setCreating(false);
        setCreatedCode(data.code);
        setNote("");
        setMaxUses("1");
        setExpiresInDays("");
      },
      onError: (e) => setError(e instanceof ApiError ? e.message : "网络请求失败"),
    });
  }

  const rows = query.data?.invitations ?? [];

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={() => {
          setError(null);
          setCreating(true);
        }}>
          生成邀请码
        </Button>
      </div>

      {createdCode ? (
        <Banner variant="success" title="邀请码已生成" className="mt-3">
          <span className="font-mono text-sm">{createdCode}</span>
        </Banner>
      ) : null}

      {query.isPending ? (
        <Skeleton className="mt-4 h-40 w-full" />
      ) : rows.length === 0 ? (
        <EmptyState title="还没有邀请码" className="mt-4" />
      ) : (
        <div className="mt-4 overflow-hidden rounded-sm border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>邀请码</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>已用</TableHead>
                <TableHead>创建人</TableHead>
                <TableHead>创建时间</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((invitation) => (
                <TableRow key={invitation.id}>
                  <TableCell>
                    <span className="font-mono text-2xs">{invitation.code}</span>
                    {invitation.note ? (
                      <p className="text-2xs text-subtle-foreground">{invitation.note}</p>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Badge variant={INVITATION_STATUS_VARIANT[invitation.status]} size="sm">
                      {INVITATION_STATUS_LABEL[invitation.status]}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-2xs tabular-nums">
                      {invitation.usedCount} / {invitation.maxUses === 0 ? "不限" : invitation.maxUses}
                    </span>
                  </TableCell>
                  <TableCell className="text-xs">{invitation.createdByHandle ?? "—"}</TableCell>
                  <TableCell className="text-xs">
                    <RelativeTime value={invitation.createdAt} locale="zh-CN" />
                  </TableCell>
                  <TableCell>
                    {invitation.status === "active" ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        className="text-destructive-strong"
                        onClick={() => setPendingRevoke(invitation)}
                      >
                        作废
                      </Button>
                    ) : (
                      <span className="text-2xs text-subtle-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>生成邀请码</DialogTitle>
          </DialogHeader>
          {error ? <Banner variant="destructive" title="没能生成">{error}</Banner> : null}
          <div className="space-y-3">
            <Field>
              <FieldLabel htmlFor="invitation-note">备注</FieldLabel>
              <Input
                id="invitation-note"
                value={note}
                onInput={(event) => setNote((event.target as HTMLInputElement).value)}
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="invitation-max-uses">可用次数</FieldLabel>
                <Input
                  id="invitation-max-uses"
                  className="font-mono tabular-nums"
                  value={maxUses}
                  onInput={(event) => setMaxUses((event.target as HTMLInputElement).value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="invitation-expires">有效天数</FieldLabel>
                <Input
                  id="invitation-expires"
                  className="font-mono tabular-nums"
                  value={expiresInDays}
                  onInput={(event) => setExpiresInDays((event.target as HTMLInputElement).value)}
                />
              </Field>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCreating(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={submit}
              disabled={createInvitation.isPending}
            >
              {createInvitation.isPending ? "生成中" : "生成"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={pendingRevoke !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRevoke(null);
        }}
        title="作废这张邀请码？"
        description="已经用它注册的账号不受影响，只是不能再用来注册。"
        tone="destructive"
        loading={revokeInvitation.isPending}
        onConfirm={() => {
          if (!pendingRevoke) return;
          revokeInvitation.mutate({ id: pendingRevoke.id }, {
            onSuccess: () => setPendingRevoke(null),
            onError: (e) => setError(e instanceof ApiError ? e.message : "网络请求失败"),
          });
        }}
      />
    </div>
  );
}

export function AuditPanel() {
  const query = useAuditOverview(true);
  const prune = usePruneAudit();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const data = query.data;

  return (
    <div className="mt-4">
      {error ? <Banner variant="destructive" title="操作没有完成" className="mb-3">{error}</Banner> : null}
      {notice ? <Banner variant="success" title={notice} className="mb-3" /> : null}

      {query.isPending || !data ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-sm border border-border px-4 py-3">
              <p className="text-2xs text-subtle-foreground">日志条数</p>
              <p className="mt-1 font-mono text-xl tabular-nums">{data.total}</p>
            </div>
            <div className="rounded-sm border border-border px-4 py-3">
              <p className="text-2xs text-subtle-foreground">可清理</p>
              <p className="mt-1 font-mono text-xl tabular-nums">{data.purgeable}</p>
            </div>
            <div className="rounded-sm border border-border px-4 py-3">
              <p className="text-2xs text-subtle-foreground">保留天数</p>
              <p className="mt-1 font-mono text-xl tabular-nums">{data.retentionDays}</p>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            {data.oldest ? (
              <p className="text-xs text-muted-foreground">
                最早一条 <RelativeTime value={data.oldest} locale="zh-CN" />
              </p>
            ) : null}
            <Button
              variant="destructive"
              size="sm"
              className="ml-auto"
              disabled={data.purgeable === 0}
              onClick={() => setConfirming(true)}
            >
              清理旧日志
            </Button>
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="清理超过保留期的日志？"
        description="只删早于保留天数的记录，本次清理会自己留一条日志。"
        tone="destructive"
        loading={prune.isPending}
        onConfirm={() => {
          prune.mutate(undefined, {
            onSuccess: (result) => {
              setConfirming(false);
              setError(null);
              setNotice("已清理 " + result.deleted + " 条");
            },
            onError: (e) => {
              setConfirming(false);
              setError(e instanceof ApiError ? e.message : "网络请求失败");
            },
          });
        }}
      />
    </div>
  );
}
