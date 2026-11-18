import { useState } from "react";
import {
  Badge,
  Banner,
  Button,
  Checkbox,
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
  useAdminTitles,
  useAuditOverview,
  useCreateInvitation,
  useCreateTitle,
  useDeleteTitle,
  usePruneAudit,
  useRevokeInvitation,
  useUpdateTitle,
} from "@/features/search/queries";
import type {
  InvitationItem,
  InvitationStatus,
  TitleItem,
} from "@/lib/types";

/**
 * 后台里与「准入」和「标记」有关的三块：头衔、邀请码、审计日志。
 *
 * 单独成文件是因为 admin.tsx 已经装下了成员、板块、标签、设置、权限。
 * 头衔是自动解锁的标签、邀请码决定谁能进来、审计是谁动过什么 ——
 * 三件事都不属于日常治理，放在一起更容易找到。
 */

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

interface TitleDraft {
  slug: string;
  name: string;
  description: string;
  minPosts: string;
  minLikes: string;
  minDays: string;
  priority: string;
  isActive: boolean;
}

const EMPTY_TITLE_DRAFT: TitleDraft = {
  slug: "",
  name: "",
  description: "",
  minPosts: "0",
  minLikes: "0",
  minDays: "0",
  priority: "0",
  isActive: true,
};

export function TitlesPanel() {
  const query = useAdminTitles(true);
  const createTitle = useCreateTitle();
  const updateTitle = useUpdateTitle();
  const deleteTitle = useDeleteTitle();

  const [draft, setDraft] = useState<TitleDraft>(EMPTY_TITLE_DRAFT);
  const [editing, setEditing] = useState<TitleItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<TitleItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function openCreate() {
    setEditing(null);
    setDraft(EMPTY_TITLE_DRAFT);
    setError(null);
    setCreating(true);
  }

  function openEdit(title: TitleItem) {
    setEditing(title);
    setDraft({
      slug: title.slug,
      name: title.name,
      description: title.description ?? "",
      minPosts: String(title.minPosts),
      minLikes: String(title.minLikes),
      minDays: String(title.minDays),
      priority: String(title.priority),
      isActive: title.isActive,
    });
    setError(null);
    setCreating(true);
  }

  const saving = createTitle.isPending || updateTitle.isPending;

  function save() {
    setError(null);
    const payload = {
      slug: draft.slug.trim(),
      name: draft.name.trim(),
      description: draft.description.trim(),
      minPosts: Number(draft.minPosts || "0"),
      minLikes: Number(draft.minLikes || "0"),
      minDays: Number(draft.minDays || "0"),
      priority: Number(draft.priority || "0"),
      isActive: draft.isActive,
    };

    if (editing) {
      updateTitle.mutate(
        { id: editing.id, ...payload },
        {
          onSuccess: () => {
            setCreating(false);
            setNotice("头衔已更新");
          },
          onError: (e) => setError(e instanceof ApiError ? e.message : "网络请求失败"),
        },
      );
      return;
    }

    createTitle.mutate(payload, {
      onSuccess: () => {
        setCreating(false);
        setNotice("头衔已创建");
      },
      onError: (e) => setError(e instanceof ApiError ? e.message : "网络请求失败"),
    });
  }

  const rows = query.data?.titles ?? [];

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={openCreate}>
          新建头衔
        </Button>
      </div>

      {notice ? <Banner variant="success" title={notice} className="mt-3" /> : null}

      {query.isPending ? (
        <Skeleton className="mt-4 h-40 w-full" />
      ) : rows.length === 0 ? (
        <EmptyState title="还没有头衔" className="mt-4" />
      ) : (
        <div className="mt-4 overflow-hidden rounded-sm border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>头衔</TableHead>
                <TableHead>标识</TableHead>
                <TableHead>门槛</TableHead>
                <TableHead>权重</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((title) => (
                <TableRow key={title.id}>
                  <TableCell>
                    <span className="text-sm font-medium">{title.name}</span>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-2xs text-subtle-foreground">{title.slug}</span>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                      {title.minPosts} / {title.minLikes} / {title.minDays}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-2xs tabular-nums">{title.priority}</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={title.isActive ? "success" : "neutral"} size="sm">
                      {title.isActive ? "启用" : "停用"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Button variant="ghost" size="xs" onClick={() => openEdit(title)}>
                        编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="text-destructive-strong"
                        onClick={() => setPendingDelete(title)}
                      >
                        删除
                      </Button>
                    </div>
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
            <DialogTitle>{editing ? "编辑头衔" : "新建头衔"}</DialogTitle>
          </DialogHeader>
          {error ? <Banner variant="destructive" title="没能保存">{error}</Banner> : null}
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="title-slug">标识</FieldLabel>
                <Input
                  id="title-slug"
                  value={draft.slug}
                  onInput={(event) => setDraft({ ...draft, slug: (event.target as HTMLInputElement).value })}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="title-name">名称</FieldLabel>
                <Input
                  id="title-name"
                  value={draft.name}
                  onInput={(event) => setDraft({ ...draft, name: (event.target as HTMLInputElement).value })}
                />
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="title-description">说明</FieldLabel>
              <Input
                id="title-description"
                value={draft.description}
                onInput={(event) => setDraft({ ...draft, description: (event.target as HTMLInputElement).value })}
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="title-posts">最少主题</FieldLabel>
                <Input
                  id="title-posts"
                  className="font-mono tabular-nums"
                  value={draft.minPosts}
                  onInput={(event) => setDraft({ ...draft, minPosts: (event.target as HTMLInputElement).value })}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="title-likes">最少获赞</FieldLabel>
                <Input
                  id="title-likes"
                  className="font-mono tabular-nums"
                  value={draft.minLikes}
                  onInput={(event) => setDraft({ ...draft, minLikes: (event.target as HTMLInputElement).value })}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="title-days">最少天数</FieldLabel>
                <Input
                  id="title-days"
                  className="font-mono tabular-nums"
                  value={draft.minDays}
                  onInput={(event) => setDraft({ ...draft, minDays: (event.target as HTMLInputElement).value })}
                />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="title-priority">排序权重</FieldLabel>
                <Input
                  id="title-priority"
                  className="font-mono tabular-nums"
                  value={draft.priority}
                  onInput={(event) => setDraft({ ...draft, priority: (event.target as HTMLInputElement).value })}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="title-active">启用</FieldLabel>
                <div className="flex h-9 items-center">
                  <Checkbox
                    id="title-active"
                    checked={draft.isActive}
                    onCheckedChange={(checked) => setDraft({ ...draft, isActive: checked === true })}
                  />
                </div>
              </Field>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCreating(false)}>
              取消
            </Button>
            <Button variant="primary" size="sm" onClick={save} disabled={saving}>
              {saving ? "保存中" : "保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="删除这个头衔？"
        description="选了这个头衔的成员会回到自动头衔。"
        tone="destructive"
        loading={deleteTitle.isPending}
        onConfirm={() => {
          if (!pendingDelete) return;
          deleteTitle.mutate(pendingDelete.id, {
            onSuccess: () => {
              setPendingDelete(null);
              setNotice("头衔已删除");
            },
            onError: (e) => setError(e instanceof ApiError ? e.message : "网络请求失败"),
          });
        }}
      />
    </div>
  );
}