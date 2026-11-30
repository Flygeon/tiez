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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Field,
  FieldHint,
  FieldLabel,
  Input,
  RelativeTime,
  Segmented,
  SegmentedItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@flygeon/design-system";
import { NavMenuEditor } from "@/features/admin/nav-menu-editor";
import { FooterEditor } from "@/features/admin/footer-editor";
import { useLocation } from "preact-iso";
import { ApiError, apiGet, apiUpload } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import { AuditPanel, InvitationsPanel } from "./admin-more.tsx";
import { CurrencyPanel } from "./admin-currency.tsx";
import { TrustPanel } from "./admin-trust.tsx";
import {
  useAdminBoards,
  useAdminGroups,
  useCreateGroup,
  useDeleteGroup,
  useGroupMembers,
  useSetGroupMembers,
  useUpdateGroup,
  useAdminResetPassword,
  useAdminSettings,
  useAdminTags,
  useAdminUsers,
  useBoardModerators,
  useCreateBoard,
  useDeleteAdminUser,
  useDeleteBoard,
  useMergeTag,
  usePatchBoard,
  usePatchTag,
  usePrivileges,
  useSetBoardModerators,
  useSetPrivileges,
  useSetUserRole,
  useExportSettings,
  useImportSettings,
  useSetUserSuspension,
  useUpdateSettings,
} from "@/features/search/queries";
import type {
  AdminGroupItem,
  AdminPasswordResetResponse,
  AdminTagItem,
  GroupMemberItem,
  BoardModeratorUser,
  AdminUserItem,
  AdminUserStatus,
  MeResponse,
  PrivilegeUserItem,
  SettingsExport,
  SiteSettingDefinition,
  SiteSettingValue,
  UploadedImage,
  UserRole,
} from "@/lib/types";

/** 管理后台改站点结构与人的角色，只有 admin 能进；治理台管内容处置，不在此屏 */

const ROLE_LABEL: Record<UserRole, string> = {
  member: "成员",
  veteran: "资深",
  moderator: "维护者",
  admin: "管理员",
};

const ROLE_VARIANT: Record<UserRole, "neutral" | "outline" | "info" | "primary"> = {
  member: "outline",
  veteran: "info",
  moderator: "primary",
  admin: "primary",
};

const USER_STATUS_LABEL: Record<AdminUserStatus, string> = {
  active: "正常",
  suspended: "已禁言",
  deleted: "已注销",
};

const USER_STATUS_VARIANT: Record<AdminUserStatus, "success" | "warning" | "destructive"> = {
  active: "success",
  suspended: "warning",
  deleted: "destructive",
};

export type AdminTab =
  | "users"
  | "groups"
  | "boards"
  | "tags"
  | "invitations"
  | "currency"
  | "trust"
  | "settings"
  | "privileges"
  | "audit";

/** 页签跟着 capabilities 走而不是角色：被单独授权的人只该看到对应页签 */
const TAB_PRIVILEGE: Record<AdminTab, string> = {
  users: "admin:users",
  groups: "admin:privileges",
  // 邀请码用成员与角色那扇门：邀请码决定「谁能进来」，与「谁能被禁言」同一种责任
  invitations: "admin:users",
  boards: "admin:boards",
  tags: "admin:tags",
  // 积分与站点设置共用「改站点的规矩」那扇门：货币与等级档位就是规则的一部分。
  currency: "admin:settings",
  // 信任等级决定「谁解锁了什么」，与成员管理同门（后端 admin:users）。
  trust: "admin:users",
  settings: "admin:settings",
  privileges: "admin:privileges",
  // 审计日志不在权限表里：只有 role = admin 能看能清，否则「能禁言」等于「能抹掉记录」
  audit: "admin:privileges",
};

const TAB_LABEL: Record<AdminTab, string> = {
  users: "成员与角色",
  groups: "权限组",
  invitations: "邀请码",
  boards: "板块",
  tags: "标签",
  currency: "积分",
  trust: "信任等级",
  settings: "站点设置",
  privileges: "后台权限",
  audit: "审计日志",
};

export function AdminScreen() {
  const { user, isPending } = useSession();
  const { route, query } = useLocation();
  const capabilities = user?.capabilities ?? [];
  const available = (Object.keys(TAB_PRIVILEGE) as AdminTab[]).filter((key) =>
    capabilities.includes(TAB_PRIVILEGE[key]),
  );

  const queryTab = typeof query?.tab === "string" ? (query.tab as AdminTab) : null;
  const [picked, setPicked] = useState<AdminTab | null>(queryTab);
  // 选中的页签若已不可用（权限被收回），回落到第一个可用的。
  const tab =
    picked && available.includes(picked)
      ? picked
      : queryTab && available.includes(queryTab)
        ? queryTab
        : (available[0] ?? null);

  if (isPending) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-4 h-40 w-full" />
      </div>
    );
  }

  if (tab === null) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Banner
          variant="info"
          title="管理后台仅对管理员开放"
          action={
            <Button variant="primary" size="sm" onClick={() => route("/")}>
              回到首页
            </Button>
          }
        >
          {user
            ? "当前账号是" + (ROLE_LABEL[user.role as UserRole] ?? user.role) + "，没有后台权限"
            : "请先登录管理员账号"}
        </Banner>
      </div>
    );
  }

  return (
    <div className="px-4 md:px-6 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">管理后台</h1>

      <div className="mt-4 overflow-x-auto">
        <Segmented
          value={tab}
          onValueChange={(value) => {
            const next = value as AdminTab;
            setPicked(next);
            route(`/admin?tab=${next}`, true);
          }}
        >
          {available.map((key) => (
            <SegmentedItem key={key} value={key}>
              {TAB_LABEL[key]}
            </SegmentedItem>
          ))}
        </Segmented>
      </div>

      {tab === "users" ? (
        <UsersPanel
          enabled
          selfId={user?.id ?? ""}
          canDelete={capabilities.includes("admin:users")}
        />
      ) : null}
      {tab === "groups" ? <GroupsPanel /> : null}
      {tab === "boards" ? <BoardsPanel enabled /> : null}
      {tab === "invitations" ? <InvitationsPanel /> : null}
      {tab === "tags" ? <TagsPanel /> : null}
      {tab === "currency" ? <CurrencyPanel /> : null}
      {tab === "trust" ? <TrustPanel /> : null}
      {tab === "settings" ? <SettingsPanel /> : null}
      {tab === "privileges" ? <PrivilegesPanel selfId={user?.id ?? ""} /> : null}
      {tab === "audit" ? <AuditPanel /> : null}
    </div>
  );
}

function UsersPanel({
  enabled,
  selfId,
  canDelete,
}: {
  enabled: boolean;
  selfId: string;
  canDelete: boolean;
}) {
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<UserRole | "all">("all");
  const [status, setStatus] = useState<AdminUserStatus | "all">("all");
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AdminUserItem | null>(null);
  const [pendingReset, setPendingReset] = useState<AdminUserItem | null>(null);
  const [resetResult, setResetResult] = useState<AdminPasswordResetResponse | null>(null);

  const users = useAdminUsers({ q: query, role, status, offset }, enabled);
  const setRoleMutation = useSetUserRole();
  const suspendMutation = useSetUserSuspension();
  const deleteUser = useDeleteAdminUser();
  const resetPassword = useAdminResetPassword();

  function changeRole(id: string, next: UserRole) {
    setError(null);
    setRoleMutation.mutate(
      { id, role: next },
      {
        onError: (e) =>
          setError(e instanceof ApiError ? e.message : "操作失败，请重试"),
      },
    );
  }

  function toggleSuspension(row: AdminUserItem) {
    setError(null);
    suspendMutation.mutate(
      { id: row.id, suspended: row.status !== "suspended" },
      {
        onError: (e) => setError(e instanceof ApiError ? e.message : "操作失败，请重试"),
      },
    );
  }

  const data = users.data;

  return (
    <div className="mt-4">
      {error ? (
        <Banner variant="destructive" title="操作没有完成" className="mb-3">
          {error}
        </Banner>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Input
          name="q"
          value={query}
          placeholder="搜索用户名或显示名"
          className="h-8 w-56"
          onInput={(event) => {
            setQuery((event.target as HTMLInputElement).value);
            setOffset(0);
          }}
        />
        <Segmented
          value={role}
          onValueChange={(value) => {
            setRole(value as UserRole | "all");
            setOffset(0);
          }}
        >
          <SegmentedItem value="all">全部</SegmentedItem>
          <SegmentedItem value="member">成员</SegmentedItem>
          <SegmentedItem value="veteran">资深</SegmentedItem>
          <SegmentedItem value="moderator">维护者</SegmentedItem>
          <SegmentedItem value="admin">管理员</SegmentedItem>
        </Segmented>
        <Segmented
          value={status}
          onValueChange={(value) => {
            setStatus(value as AdminUserStatus | "all");
            setOffset(0);
          }}
        >
          <SegmentedItem value="all">全部状态</SegmentedItem>
          <SegmentedItem value="active">正常</SegmentedItem>
          <SegmentedItem value="suspended">已禁言</SegmentedItem>
          <SegmentedItem value="deleted">已注销</SegmentedItem>
        </Segmented>
        {data ? (
          <span className="ml-auto font-mono text-2xs tabular-nums text-subtle-foreground">
            共 {data.total} 人
          </span>
        ) : null}
      </div>

      {users.isPending ? <Skeleton className="mt-3 h-40 w-full" /> : null}

      {users.isError ? (
        <Banner variant="destructive" title="没能加载成员列表" className="mt-3">
          {users.error instanceof ApiError ? users.error.message : "请稍后再试"}
        </Banner>
      ) : null}

      {data && data.users.length === 0 ? (
        <EmptyState className="mt-3" title="没有匹配的成员" />
      ) : null}

      {data && data.users.length > 0 ? (
        <>
          <div className="mt-3 overflow-hidden rounded-card border border-card-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>UID</TableHead>
                  <TableHead>成员</TableHead>
                  <TableHead>角色</TableHead>
                  <TableHead>信任</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>主题 / 楼层</TableHead>
                  <TableHead>注册于</TableHead>
                  <TableHead>最后活跃</TableHead>
                  <TableHead>操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.users.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono text-2xs tabular-nums text-muted-foreground">
                      {row.memberNo}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="text-sm font-medium">{row.displayName}</span>
                        <span className="font-mono text-2xs text-subtle-foreground">
                          @{row.handle}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={ROLE_VARIANT[row.role]} size="sm">
                        {ROLE_LABEL[row.role]}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-2xs tabular-nums">
                      {row.trustLevel}
                    </TableCell>
                    <TableCell>
                      <Badge variant={USER_STATUS_VARIANT[row.status]} size="sm" dot>
                        {USER_STATUS_LABEL[row.status]}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-2xs tabular-nums">
                      {row.threadCount} / {row.postCount}
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-2xs text-subtle-foreground">
                      <RelativeTime value={row.createdAt} locale="zh-CN" />
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-2xs text-subtle-foreground">
                      {row.lastSeenAt ? (
                        <RelativeTime value={row.lastSeenAt} locale="zh-CN" />
                      ) : (
                        "从未登录"
                      )}
                    </TableCell>
                    <TableCell>
                      {/* 自己的角色不能改：手滑降级后没有另一个管理员能救你。 */}
                      {row.id === selfId ? (
                        <span className="text-2xs text-subtle-foreground">（你自己）</span>
                      ) : (
                        <>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="xs" disabled={setRoleMutation.isPending}>
                              改主组
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuLabel>主组设为</DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            {(Object.keys(ROLE_LABEL) as UserRole[]).map((r) => (
                              <DropdownMenuItem
                                key={r}
                                disabled={r === row.role}
                                onSelect={() => changeRole(row.id, r)}
                              >
                                {ROLE_LABEL[r]}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                        {row.status === "deleted" ? null : (
                          <Button
                            variant="ghost"
                            size="xs"
                            disabled={suspendMutation.isPending}
                            onClick={() => toggleSuspension(row)}
                          >
                            {row.status === "suspended" ? "解禁" : "禁言"}
                          </Button>
                        )}
                        {row.status === "deleted" ? null : (
                          <Button
                            variant="ghost"
                            size="xs"
                            disabled={resetPassword.isPending}
                            onClick={() => setPendingReset(row)}
                          >
                            重置密码
                          </Button>
                        )}
                        {canDelete && row.status !== "deleted" ? (
                          <Button
                            variant="ghost"
                            size="xs"
                            className="text-destructive-strong"
                            onClick={() => setPendingDelete(row)}
                          >
                            删除
                          </Button>
                        ) : null}
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <Button
              variant="outline"
              size="xs"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - 20))}
            >
              上一页
            </Button>
            <span className="font-mono text-2xs tabular-nums text-subtle-foreground">
              {offset + 1}–{Math.min(offset + 20, data.total)} / {data.total}
            </span>
            <Button
              variant="outline"
              size="xs"
              disabled={offset + 20 >= data.total}
              onClick={() => setOffset(offset + 20)}
            >
              下一页
            </Button>
          </div>
        </>
      ) : null}

      <ConfirmDialog
        open={pendingReset !== null}
        onOpenChange={(open) => {
          if (!open) setPendingReset(null);
        }}
        title="重置这个人的密码？"
        description={
          (pendingReset
            ? "目标：" + pendingReset.displayName + "（@" + pendingReset.handle + "）。"
            : "") +
          "原密码立刻失效，该账号在全部设备上被登出，并生成一串临时密码。"
        }
        confirmLabel="重置"
        loading={resetPassword.isPending}
        onConfirm={() => {
          if (!pendingReset) return;
          const target = pendingReset;
          resetPassword.mutate(
            { id: target.id },
            {
              onSuccess: (data) => {
                setPendingReset(null);
                setResetResult(data);
              },
              onError: (e) => {
                setPendingReset(null);
                setError(e instanceof ApiError ? e.message : "操作失败，请重试");
              },
            },
          );
        }}
      />

      <Dialog
        open={resetResult !== null}
        onOpenChange={(open) => {
          if (!open) setResetResult(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>临时密码</DialogTitle>
          </DialogHeader>
          <Banner variant="warning" title="只显示这一次" className="mt-3" />
          <p className="mt-3 font-mono text-sm break-all">{resetResult?.password ?? ""}</p>
          <DialogFooter className="mt-4">
            <Button variant="primary" size="sm" onClick={() => setResetResult(null)}>
              我已记下
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="删除这个账号？"
        description={
          (pendingDelete
            ? "目标：" + pendingDelete.displayName + "（@" + pendingDelete.handle + "）。"
            : "") +
          "有痕迹的账号会保留内容并标记为已注销；没有任何痕迹的账号会被直接物理删除。"
        }
        confirmLabel="删除"
        tone="destructive"
        loading={deleteUser.isPending}
        onConfirm={() => {
          if (!pendingDelete) return;
          deleteUser.mutate(
            { id: pendingDelete.id },
            {
              onSuccess: () => setPendingDelete(null),
              onError: (e) => {
                setPendingDelete(null);
                setError(e instanceof ApiError ? e.message : "操作失败，请重试");
              },
            },
          );
        }}
      />
    </div>
  );
}

function BoardsPanel({ enabled }: { enabled: boolean }) {
  const boards = useAdminBoards(enabled);
  const createBoard = useCreateBoard();
  const patchBoard = usePatchBoard();
  const deleteBoard = useDeleteBoard();

  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string; threadCount: number } | null>(null);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [editing, setEditing] = useState<{ id: string; name: string; summary: string; position: number } | null>(null);
  const [managing, setManaging] = useState<{ id: string; name: string } | null>(null);

  function reportError(e: unknown) {
    setError(e instanceof ApiError ? e.message : "操作失败，请重试");
  }

  return (
    <div className="mt-4">
      {error ? (
        <Banner variant="destructive" title="操作没有完成" className="mb-3">
          {error}
        </Banner>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 text-sm text-muted-foreground">
          板块的 slug 一旦创建就不能改：它已经出现在 URL 与外部链接里。
        </p>
        <Button variant="primary" size="sm" className="ml-auto" onClick={() => setCreating(true)}>
          新建板块
        </Button>
      </div>

      {boards.isPending ? <Skeleton className="mt-3 h-40 w-full" /> : null}

      {boards.data && boards.data.boards.length === 0 ? (
        <EmptyState className="mt-3" title="还没有板块" />
      ) : null}

      {boards.data && boards.data.boards.length > 0 ? (
        <div className="mt-3 overflow-hidden rounded-card border border-card-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>板块</TableHead>
                <TableHead>slug</TableHead>
                <TableHead>位置</TableHead>
                <TableHead>主题数</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {boards.data.boards.map((board) => (
                <TableRow key={board.id}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="text-sm font-medium">{board.name}</span>
                      {board.summary ? (
                        <span className="text-2xs text-muted-foreground">{board.summary}</span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-2xs">/{board.slug}</TableCell>
                  <TableCell className="font-mono text-2xs tabular-nums">{board.position}</TableCell>
                  <TableCell className="font-mono text-2xs tabular-nums">{board.threadCount}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => setManaging({ id: board.id, name: board.name })}
                      >
                        版主
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() =>
                          setEditing({
                            id: board.id,
                            name: board.name,
                            summary: board.summary ?? "",
                            position: board.position,
                          })
                        }
                      >
                        编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="text-destructive-strong"
                        onClick={() =>
                          setPendingDelete({
                            id: board.id,
                            name: board.name,
                            threadCount: board.threadCount,
                          })
                        }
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
      ) : null}

      {/* 新建 */}
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建板块</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Field>
              <FieldLabel htmlFor="board-slug">slug</FieldLabel>
              <Input
                id="board-slug"
                name="slug"
                value={slug}
                className="font-mono"
                placeholder="例如 devtools"
                onInput={(event) => setSlug((event.target as HTMLInputElement).value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="board-name">名称</FieldLabel>
              <Input
                id="board-name"
                name="name"
                value={name}
                onInput={(event) => setName((event.target as HTMLInputElement).value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="board-summary">简介</FieldLabel>
              <Input
                id="board-summary"
                name="summary"
                value={summary}
                onInput={(event) => setSummary((event.target as HTMLInputElement).value)}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={createBoard.isPending}
              onClick={() => {
                setError(null);
                createBoard.mutate(
                  { slug, name, summary: summary || undefined },
                  {
                    onSuccess: () => {
                      setCreating(false);
                      setSlug("");
                      setName("");
                      setSummary("");
                    },
                    onError: reportError,
                  },
                );
              }}
            >
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 编辑 */}
      <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑板块</DialogTitle>
          </DialogHeader>
          {editing ? (
            <div className="space-y-3 py-2">
              <Field>
                <FieldLabel htmlFor="edit-board-name">名称</FieldLabel>
                <Input
                  id="edit-board-name"
                  value={editing.name}
                  onInput={(event) => {
                    setEditing({ ...editing, name: (event.target as HTMLInputElement).value });
                  }}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="edit-board-summary">简介</FieldLabel>
                <Input
                  id="edit-board-summary"
                  value={editing.summary}
                  onInput={(event) => {
                    setEditing({ ...editing, summary: (event.target as HTMLInputElement).value });
                  }}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="edit-board-position">显示位置（小的在前）</FieldLabel>
                <Input
                  id="edit-board-position"
                  type="number"
                  value={String(editing.position)}
                  onInput={(event) => {
                    setEditing({
                      ...editing,
                      position: Number((event.target as HTMLInputElement).value) || 0,
                    });
                  }}
                />
              </Field>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={patchBoard.isPending}
              onClick={() => {
                if (!editing) return;
                setError(null);
                patchBoard.mutate(
                  {
                    id: editing.id,
                    name: editing.name,
                    summary: editing.summary || null,
                    position: editing.position,
                  },
                  {
                    onSuccess: () => setEditing(null),
                    onError: reportError,
                  },
                );
              }}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="删除这个板块？"
        description={
          (pendingDelete ? "目标：" + pendingDelete.name + "。" : "") +
          (pendingDelete && pendingDelete.threadCount > 0
            ? "这个板块下还有 " + pendingDelete.threadCount + " 个主题，后端会拒绝删除。"
            : "板块下的主题会被一并拒绝删除 —— 删板块不做连带删除。")
        }
        confirmLabel="删除"
        tone="destructive"
        loading={deleteBoard.isPending}
        onConfirm={() => {
          if (!pendingDelete) return;
          setError(null);
          deleteBoard.mutate(pendingDelete.id, {
            onSuccess: () => setPendingDelete(null),
            onError: (e) => {
              setPendingDelete(null);
              reportError(e);
            },
          });
        }}
      />

      <BoardModeratorsDialog board={managing} onClose={() => setManaging(null)} />
    </div>
  );
}

/** 版主不是维护者：角色仍是成员，只在本板块能锁主题、藏楼层、改标题 */
function BoardModeratorsDialog({
  board,
  onClose,
}: {
  board: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const moderators = useBoardModerators(board?.id ?? "", q, board !== null);
  const save = useSetBoardModerators();

  const current: BoardModeratorUser[] = moderators.data?.moderators ?? [];
  const candidates: BoardModeratorUser[] = moderators.data?.candidates ?? [];

  function apply(userIds: string[]) {
    if (!board) return;
    setError(null);
    save.mutate(
      { id: board.id, userIds },
      { onError: (e) => setError(e instanceof ApiError ? e.message : "没有保存成功，请重试") },
    );
  }

  return (
    <Dialog
      open={board !== null}
      onOpenChange={(open) => {
        if (!open) {
          setQ("");
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{board ? board.name + " · 版主" : "版主"}</DialogTitle>
        </DialogHeader>

        {error ? (
          <Banner variant="destructive" title="没有保存成功" className="mb-3">
            {error}
          </Banner>
        ) : null}

        <div className="space-y-4 py-2">
          <div>
            <p className="mb-2 text-2xs font-medium text-subtle-foreground">
              当前版主
            </p>
            {current.length === 0 ? (
              <p className="text-sm text-muted-foreground">还没有指定版主</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {current.map((item) => (
                  <span
                    key={item.id}
                    className="flex items-center gap-2 rounded-sm border border-border px-2 py-1 text-sm"
                  >
                    {item.displayName}
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={save.isPending}
                      aria-label={"移除 " + item.handle}
                      onClick={() => apply(current.filter((one) => one.id !== item.id).map((one) => one.id))}
                    >
                      移除
                    </Button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <Field>
              <FieldLabel htmlFor="board-moderator-search">添加成员</FieldLabel>
              <Input
                id="board-moderator-search"
                name="q"
                value={q}
                onInput={(event) => setQ((event.target as HTMLInputElement).value)}
              />
            </Field>
            <div className="mt-2 space-y-1">
              {moderators.isPending ? <Skeleton className="h-16 w-full" /> : null}
              {!moderators.isPending && candidates.length === 0 ? (
                <p className="text-sm text-muted-foreground">没有可选成员</p>
              ) : null}
              {candidates.map((item) => (
                <div key={item.id} className="flex items-center gap-2">
                  <span className="text-sm">{item.displayName}</span>
                  <span className="font-mono text-2xs text-muted-foreground">@{item.handle}</span>
                  <Button
                    variant="outline"
                    size="xs"
                    className="ml-auto"
                    disabled={save.isPending}
                    onClick={() => apply([...current.map((one) => one.id), item.id])}
                  >
                    添加
                  </Button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 设置值在输入框里的样子：布尔用 "true" / "false"，其余直接转字符串。 */
function toDraftValue(value: SiteSettingValue): string {
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

/** 字段清单来自接口 catalog，不手写：新增设置只需改服务端目录 */
function SettingsPanel() {
  const settings = useAdminSettings(true);
  const update = useUpdateSettings();
  const exportSettings = useExportSettings();
  const importSettings = useImportSettings();
  const [draft, setDraft] = useState<Record<string, string>>({});
  /** 勾了「清除」的敏感项：提交时显式写空串，与「没填」区分开。 */
  const [clears, setClears] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  /** 上次保存后需要重启才生效的键。 */
  const [restartKeys, setRestartKeys] = useState<string[]>([]);

  const data = settings.data;

  async function uploadAsset(key: string, input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setError(null);
    setUploadingKey(key);
    try {
      const uploaded = await apiUpload<UploadedImage>("/api/uploads", file);
      setValue(key, uploaded.url);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "图片上传失败，请重试");
    } finally {
      setUploadingKey(null);
    }
  }

  function valueOf(definition: SiteSettingDefinition): string {
    const current = data?.settings[definition.key] ?? definition.default;
    return draft[definition.key] ?? toDraftValue(current);
  }

  /** 条件显示：切到 Resend 就收起 SMTP 参数，反之亦然。判定用当前草稿值，改完立刻生效。 */
  function isVisible(definition: SiteSettingDefinition): boolean {
    if (definition.hidden) return false;
    const condition = definition.visibleWhen;
    if (!condition) return true;
    const target = data?.catalog.find((item) => item.key === condition.key);
    return (target ? valueOf(target) : "") === condition.equals;
  }

  function pendingValues(): Record<string, SiteSettingValue> {
    const values: Record<string, SiteSettingValue> = {};
    if (!data) return values;
    for (const definition of data.catalog) {
      if (definition.hidden) continue;
      const key = definition.key;

      // 敏感项空串 = 没动：接口回的值恒为空串，真要清掉得点「清除」再提交 ""
      if (definition.type === "secret") {
        if (clears[key]) {
          values[key] = "";
          continue;
        }
        const typed = draft[key];
        if (typed === undefined || typed.trim().length === 0) continue;
        values[key] = typed;
        continue;
      }

      const raw = draft[key];
      if (raw === undefined) continue;
      const current = data.settings[key] ?? definition.default;
      if (raw === toDraftValue(current)) continue;
      if (definition.type === "boolean") values[key] = raw === "true";
      else if (definition.type === "integer") values[key] = Number(raw);
      else values[key] = raw;
    }
    return values;
  }

  const pending = pendingValues();
  const dirty = Object.keys(pending).length > 0;

  /** 记一次改动：清掉「已保存」横幅，并把值写进草稿。 */
  function setValue(key: string, value: string) {
    setSaved(false);
    setDraft((previous) => ({ ...previous, [key]: value }));
  }

  /** 控件类型由服务端给的 type 决定，前端不猜「这一项大概是开关」 */
  function renderField(definition: SiteSettingDefinition) {
    const id = "setting-" + definition.key;

    if (definition.type === "secret") {
      const state = data?.secrets[definition.key] ?? "unset";
      const clearing = clears[definition.key] === true;
      return (
        <Field key={definition.key}>
          <FieldLabel htmlFor={id}>{definition.label}</FieldLabel>
          <div className="flex items-center gap-2">
            <Input
              id={id}
              name={definition.key}
              type="password"
              autoComplete="new-password"
              disabled={clearing}
              value={clearing ? "" : valueOf(definition)}
              placeholder={
                state === "set"
                  ? "已配置，留空表示不修改"
                  : state === "broken"
                    ? "无法解密，请重新填写"
                    : "未配置"
              }
              onInput={(event) => setValue(definition.key, (event.target as HTMLInputElement).value)}
            />
            <Badge
              variant={state === "set" ? "success" : state === "broken" ? "destructive" : "neutral"}
            >
              {state === "set" ? "已配置" : state === "broken" ? "需要重填" : "未配置"}
            </Badge>
          </div>
          <label className="flex items-center gap-2">
            <Checkbox
              checked={clearing}
              onCheckedChange={(checked) => {
                setSaved(false);
                setClears((previous) => ({ ...previous, [definition.key]: checked === true }));
              }}
            />
            <span className="text-sm">清除已保存的值</span>
          </label>
          {definition.description ? <FieldHint>{definition.description}</FieldHint> : null}
        </Field>
      );
    }

    if (definition.type === "boolean") {
      return (
        <Field key={definition.key}>
          <label className="flex items-center gap-2">
            <Checkbox
              checked={valueOf(definition) === "true"}
              onCheckedChange={(checked) => setValue(definition.key, checked ? "true" : "false")}
            />
            <span className="text-sm">{definition.label}</span>
          </label>
          {definition.description ? <FieldHint>{definition.description}</FieldHint> : null}
        </Field>
      );
    }

    if (definition.type === "enum") {
      const options = definition.options ?? [];
      return (
        <Field key={definition.key}>
          <FieldLabel htmlFor={id}>{definition.label}</FieldLabel>
          <Select value={valueOf(definition)} onValueChange={(value) => setValue(definition.key, value)}>
            <SelectTrigger id={id} aria-label={definition.label}>
              <SelectValue placeholder={definition.label} />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option} value={option}>
                  {definition.optionLabels?.[option] ?? option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {definition.description ? <FieldHint>{definition.description}</FieldHint> : null}
        </Field>
      );
    }

    if (definition.key === "site.logoUrl" || definition.key === "site.faviconUrl") {
      const currentUrl = valueOf(definition).trim();
      const siteTitle = (draft["site.title"] ?? String(data?.settings["site.title"] ?? "Tiez")).trim() || "Tiez";
      const fileInputId = `${id}-file`;
      const isUploading = uploadingKey === definition.key;
      return (
        <Field key={definition.key}>
          <FieldLabel htmlFor={id}>{definition.label}</FieldLabel>
          <div className="flex flex-wrap items-center gap-3">
            {currentUrl ? (
              <img
                src={currentUrl}
                alt={definition.label}
                className="size-9 shrink-0 rounded-sm border border-border bg-surface object-contain p-1"
              />
            ) : definition.key === "site.logoUrl" ? (
              <span
                aria-hidden
                className="grid size-9 shrink-0 place-items-center rounded-sm bg-primary font-mono text-sm font-bold text-primary-foreground"
              >
                {siteTitle.slice(0, 1).toUpperCase()}
              </span>
            ) : null}
            <Input
              id={id}
              name={definition.key}
              type="text"
              value={valueOf(definition)}
              placeholder="输入图片地址或点击右侧上传"
              className="min-w-0 flex-1"
              onInput={(event) => setValue(definition.key, (event.target as HTMLInputElement).value)}
            />
            <Input
              id={fileInputId}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(event) => void uploadAsset(definition.key, event.target as HTMLInputElement)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isUploading}
              onClick={() => document.getElementById(fileInputId)?.click()}
            >
              {isUploading ? "上传中…" : "上传图片"}
            </Button>
            {currentUrl ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setValue(definition.key, "")}
              >
                清除
              </Button>
            ) : null}
          </div>
          {definition.description ? <FieldHint>{definition.description}</FieldHint> : null}
        </Field>
      );
    }

    return (
      <Field key={definition.key}>
        <FieldLabel htmlFor={id}>{definition.label}</FieldLabel>
        <Input
          id={id}
          name={definition.key}
          type={definition.type === "integer" ? "number" : "text"}
          value={valueOf(definition)}
          className={definition.type === "integer" ? "font-mono tabular-nums" : undefined}
          onInput={(event) => setValue(definition.key, (event.target as HTMLInputElement).value)}
        />
        {definition.description ? <FieldHint>{definition.description}</FieldHint> : null}
      </Field>
    );
  }

  /** 导出：接口给的是 JSON，这里把它存成文件。 */
  function handleExport() {
    setError(null);
    exportSettings.mutate(undefined, {
      onSuccess: (payload) => {
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "tiez-settings-" + payload.exportedAt.slice(0, 10) + ".json";
        link.click();
        URL.revokeObjectURL(url);
      },
      onError: (e) => setError(e instanceof ApiError ? e.message : "导出失败，请重试"),
    });
  }

  /** 导入：文件内容原样交给服务端，校验与写入都只有服务端那一份实现。 */
  async function handleImport(input: HTMLInputElement) {
    const file = input.files?.[0];
    // 清掉选择，否则同一个文件改完再选一次不会触发 change。
    input.value = "";
    if (!file) return;

    setError(null);
    setNotice(null);

    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      setError("这个文件不是有效的 JSON");
      return;
    }

    importSettings.mutate(parsed as SettingsExport, {
      onSuccess: (result) => {
        setDraft({});
        setClears({});
        setRestartKeys(result.restartRequired);
        setSaved(true);
        setNotice(
          result.skippedSecrets.length > 0
            ? "已导入 " + result.imported.length + " 项；密钥类需重新填写 " + result.skippedSecrets.length + " 项"
            : "已导入 " + result.imported.length + " 项",
        );
      },
      onError: (e) => setError(e instanceof ApiError ? e.message : "导入失败，请重试"),
    });
  }

  return (
    <div className="mt-4 max-w-3xl">
      <NavMenuEditor />
      <FooterEditor />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={exportSettings.isPending}
          onClick={handleExport}
        >
          导出配置
        </Button>
        <Input
          type="file"
          accept="application/json,.json"
          aria-label="导入配置文件"
          className="max-w-64"
          onChange={(event) => {
            void handleImport(event.currentTarget);
          }}
        />
      </div>

      {error ? (
        <Banner variant="destructive" title="操作没有完成" className="mb-3">
          {error}
        </Banner>
      ) : null}

      {notice ? <Banner variant="info" title="导入完成" className="mb-3">{notice}</Banner> : null}

      {saved && !dirty ? (
        <Banner variant="success" title="设置已保存" className="mb-3" />
      ) : null}

      {restartKeys.length > 0 ? (
        <Banner variant="warning" title="需要重启后端才生效" className="mb-3">
          {restartKeys
            .map((key) => data?.catalog.find((definition) => definition.key === key)?.label ?? key)
            .join("、")}
        </Banner>
      ) : null}

      {settings.isPending ? <Skeleton className="h-40 w-full" /> : null}

      {settings.isError ? (
        <Banner variant="destructive" title="没能加载站点设置">
          {settings.error instanceof ApiError ? settings.error.message : "请稍后再试"}
        </Banner>
      ) : null}

      {data ? (
        <div className="space-y-6">
          {/* 分组顺序与分组名都由接口下发，前端不写死分类，否则新增一类要改两份名单 */}
          {data.categories.map((category) => {
            const fields = data.catalog.filter(
              (definition) => isVisible(definition) && definition.category === category.key,
            );
            if (fields.length === 0) return null;
            return (
              <section key={category.key} className="space-y-3">
                <h3 className="text-sm font-semibold">{category.label}</h3>
                {fields.map((definition) => renderField(definition))}
              </section>
            );
          })}


          <div className="flex items-center gap-2 pt-1">
            <Button
              variant="primary"
              size="sm"
              disabled={!dirty || update.isPending}
              onClick={() => {
                setError(null);
                update.mutate(
                  { values: pending },
                  {
                    onSuccess: (payload) => {
                      setDraft({});
                      setClears({});
                      setRestartKeys(payload.restartRequired);
                      setSaved(true);
                    },
                    onError: (e) =>
                      setError(e instanceof ApiError ? e.message : "操作失败，请重试"),
                  },
                );
              }}
            >
              保存
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!dirty}
              onClick={() => {
                setDraft({});
                setError(null);
              }}
            >
              放弃修改
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 权限勾选即生效、不设保存：攒着提交会留下「到底哪几项变了」的疑问 */
function PrivilegesPanel({ selfId }: { selfId: string }) {
  const { setUser } = useSession();
  const [query, setQuery] = useState("");
  const privileges = usePrivileges(query, true);
  const setPrivileges = useSetPrivileges();
  const [error, setError] = useState<string | null>(null);

  const data = privileges.data;

  function toggle(user: PrivilegeUserItem, key: string, next: boolean) {
    const grants = next
      ? [...user.grants.filter((item) => item !== key), key]
      : user.grants.filter((item) => item !== key);

    setError(null);
    setPrivileges.mutate(
      { userId: user.id, grants },
      {
        onError: (e) => setError(e instanceof ApiError ? e.message : "操作失败，请重试"),
        onSuccess: async () => {
          // 被改的可能是自己：重新问一次「我是谁」，否则页签与侧栏入口要刷新才变。
          try {
            const me = await apiGet<MeResponse>("/api/auth/me");
            setUser(me.user);
          } catch {
            // 刷新失败不影响这次授予本身，下次开页面会重新问。
          }
        },
      },
    );
  }

  return (
    <div className="mt-4">
      {error ? (
        <Banner variant="destructive" title="权限没有保存" className="mb-3">
          {error}
        </Banner>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Input
          name="q"
          value={query}
          placeholder="搜索用户名或显示名"
          className="h-8 w-56"
          onInput={(event) => setQuery((event.target as HTMLInputElement).value)}
        />
      </div>

      {privileges.isPending ? <Skeleton className="mt-3 h-40 w-full" /> : null}

      {privileges.isError ? (
        <Banner variant="destructive" title="没能加载权限面板" className="mt-3">
          {privileges.error instanceof ApiError ? privileges.error.message : "请稍后再试"}
        </Banner>
      ) : null}

      {data && data.users.length === 0 ? (
        <EmptyState className="mt-3" title="没有匹配的成员" />
      ) : null}

      {data && data.users.length > 0 ? (
        <div className="mt-3 overflow-hidden rounded-card border border-card-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>成员</TableHead>
                {data.privileges.map((privilege) => (
                  <TableHead key={privilege.key}>{privilege.label}</TableHead>
                ))}
                <TableHead>角色</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.users.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="text-sm font-medium">{row.displayName}</span>
                      <span className="font-mono text-2xs text-subtle-foreground">
                        @{row.handle}
                        {row.id === selfId ? "（你自己）" : ""}
                      </span>
                    </div>
                  </TableCell>
                  {data.privileges.map((privilege) => (
                    <TableCell key={privilege.key}>
                      <Checkbox
                        checked={row.grants.includes(privilege.key)}
                        disabled={setPrivileges.isPending}
                        onCheckedChange={(checked) => toggle(row, privilege.key, checked)}
                      />
                    </TableCell>
                  ))}
                  <TableCell>
                    <Badge variant={ROLE_VARIANT[row.role]} size="sm">
                      {ROLE_LABEL[row.role]}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
    </div>
  );
}

/** 标签只给改名与合并、不给删除：删掉仍在用的标签等于让那些主题少一个入口 */
function TagsPanel() {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const tags = useAdminTags(query, true);
  const patchTag = usePatchTag();
  const mergeTag = useMergeTag();

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editing, setEditing] = useState<AdminTagItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editSlug, setEditSlug] = useState("");

  const [merging, setMerging] = useState<AdminTagItem | null>(null);
  const [mergeTarget, setMergeTarget] = useState("");

  function reportError(e: unknown) {
    setNotice(null);
    setError(e instanceof ApiError ? e.message : "操作失败，请重试");
  }

  const rows = tags.data?.tags ?? [];
  const mergeCandidates = merging ? rows.filter((row) => row.id !== merging.id) : [];

  return (
    <div className="mt-4">
      {error ? (
        <Banner variant="destructive" title="操作没有完成" className="mb-3">
          {error}
        </Banner>
      ) : null}
      {notice ? <Banner variant="success" title={notice} className="mb-3" /> : null}

      <div className="flex items-center gap-2">
        <Input
          name="q"
          value={draft}
          aria-label="搜索标签"
          onInput={(event) => setDraft((event.target as HTMLInputElement).value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              setQuery(draft);
            }
          }}
        />
        <Button variant="secondary" size="sm" onClick={() => setQuery(draft)}>
          搜索
        </Button>
      </div>

      {tags.isPending ? <Skeleton className="mt-3 h-40 w-full" /> : null}

      {!tags.isPending && rows.length === 0 ? (
        <EmptyState className="mt-3" title="没有匹配的标签" />
      ) : null}

      {rows.length > 0 ? (
        <div className="mt-3 overflow-hidden rounded-card border border-card-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>标签</TableHead>
                <TableHead>slug</TableHead>
                <TableHead>主题数</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((tag) => (
                <TableRow key={tag.id}>
                  <TableCell className="text-sm font-medium">{tag.name}</TableCell>
                  <TableCell className="font-mono text-2xs">{tag.slug}</TableCell>
                  <TableCell className="font-mono text-2xs tabular-nums">{tag.usageCount}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          setEditing(tag);
                          setEditName(tag.name);
                          setEditSlug(tag.slug);
                        }}
                      >
                        改名
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={rows.length < 2}
                        onClick={() => {
                          setMerging(tag);
                          setMergeTarget("");
                        }}
                      >
                        合并
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>改标签</DialogTitle>
          </DialogHeader>
          {editing ? (
            <div className="space-y-3 py-2">
              <Field>
                <FieldLabel htmlFor="tag-name">名称</FieldLabel>
                <Input
                  id="tag-name"
                  value={editName}
                  onInput={(event) => setEditName((event.target as HTMLInputElement).value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="tag-slug">slug</FieldLabel>
                <Input
                  id="tag-slug"
                  className="font-mono"
                  value={editSlug}
                  onInput={(event) => setEditSlug((event.target as HTMLInputElement).value)}
                />
              </Field>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={patchTag.isPending}
              onClick={() => {
                if (!editing) return;
                setError(null);
                setNotice(null);
                const payload: { id: string; name?: string; slug?: string } = { id: editing.id };
                const name = editName.trim();
                const slug = editSlug.trim().toLowerCase();
                if (name !== editing.name) payload.name = name;
                if (slug !== editing.slug) payload.slug = slug;
                // 一项都没改就不发请求：空 PATCH 会被 schema 的 refine 拒掉。
                if (payload.name === undefined && payload.slug === undefined) {
                  setEditing(null);
                  return;
                }
                patchTag.mutate(payload, {
                  onSuccess: () => setEditing(null),
                  onError: reportError,
                });
              }}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={merging !== null}
        onOpenChange={(open) => {
          if (!open) setMerging(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>合并标签</DialogTitle>
          </DialogHeader>
          {merging ? (
            <div className="space-y-3 py-2">
              <p className="text-sm">
                <span className="font-medium">{merging.name}</span>
                <span className="ml-1 font-mono text-2xs text-subtle-foreground">
                  {merging.usageCount} 个主题
                </span>
              </p>
              <Field>
                <FieldLabel htmlFor="merge-target">目标标签</FieldLabel>
                <Select value={mergeTarget} onValueChange={setMergeTarget}>
                  <SelectTrigger id="merge-target" aria-label="目标标签">
                    <SelectValue placeholder="选一个标签" />
                  </SelectTrigger>
                  <SelectContent>
                    {mergeCandidates.map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {candidate.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setMerging(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={mergeTag.isPending || !mergeTarget}
              onClick={() => {
                if (!merging || !mergeTarget) return;
                mergeTag.mutate(
                  { sourceId: merging.id, targetId: mergeTarget },
                  {
                    onSuccess: (data) => {
                      setMerging(null);
                      setError(null);
                      setNotice("已合并 " + data.mergedThreads + " 个主题到「" + data.target.name + "」");
                    },
                    onError: reportError,
                  },
                );
              }}
            >
              {mergeTag.isPending ? "合并中" : "合并"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** 权限组只勾权限键、不写条件，逐条解释配置会让「谁能做什么」没人说得清 */
interface GroupDraft {
  slug: string;
  name: string;
  description: string;
  permissions: string[];
}

const EMPTY_GROUP_DRAFT: GroupDraft = { slug: "", name: "", description: "", permissions: [] };

export function GroupsPanel() {
  const query = useAdminGroups("", true);
  const createGroup = useCreateGroup();
  const updateGroup = useUpdateGroup();
  const deleteGroup = useDeleteGroup();
  const setMembers = useSetGroupMembers();

  const [draft, setDraft] = useState<GroupDraft>(EMPTY_GROUP_DRAFT);
  const [editing, setEditing] = useState<AdminGroupItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AdminGroupItem | null>(null);
  const [memberGroup, setMemberGroup] = useState<AdminGroupItem | null>(null);
  const [memberQuery, setMemberQuery] = useState("");
  const [selection, setSelection] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const members = useGroupMembers(memberGroup ? memberGroup.id : null);
  const search = useAdminUsers(
    { q: memberQuery, role: "all", status: "active", offset: 0 },
    Boolean(memberGroup),
  );

  const selected = selection ?? (members.data?.members ?? []).map((item) => item.id);

  const permissions = query.data?.permissions ?? [];

  function openCreate() {
    setEditing(null);
    setDraft(EMPTY_GROUP_DRAFT);
    setError(null);
    setCreating(true);
  }

  function openEdit(group: AdminGroupItem) {
    setEditing(group);
    setDraft({
      slug: group.slug,
      name: group.name,
      description: group.description ?? "",
      permissions: group.permissions,
    });
    setError(null);
    setCreating(true);
  }

  function toggleDraftPermission(key: string, checked: boolean) {
    setDraft((current) => ({
      ...current,
      permissions: checked
        ? [...current.permissions.filter((item) => item !== key), key]
        : current.permissions.filter((item) => item !== key),
    }));
  }

  const saving = createGroup.isPending || updateGroup.isPending;

  function saveGroup() {
    setError(null);
    const payload = {
      slug: draft.slug.trim(),
      name: draft.name.trim(),
      description: draft.description.trim(),
      permissions: draft.permissions,
    };
    if (editing) {
      updateGroup.mutate(
        { id: editing.id, ...payload },
        {
          onSuccess: () => {
            setCreating(false);
            setNotice("权限组已更新");
          },
          onError: (e) => setError(e instanceof ApiError ? e.message : "网络请求失败"),
        },
      );
      return;
    }
    createGroup.mutate(payload, {
      onSuccess: () => {
        setCreating(false);
        setNotice("权限组已创建");
      },
      onError: (e) => setError(e instanceof ApiError ? e.message : "网络请求失败"),
    });
  }

  function toggleMember(userId: string) {
    setSelection(selected.includes(userId) ? selected.filter((id) => id !== userId) : [...selected, userId]);
  }

  function saveMembers() {
    if (!memberGroup) return;
    setError(null);
    setMembers.mutate(
      { groupId: memberGroup.id, userIds: selected },
      {
        onSuccess: () => {
          setMemberGroup(null);
          setSelection(null);
          setMemberQuery("");
          setNotice("成员已保存");
        },
        onError: (e) => setError(e instanceof ApiError ? e.message : "网络请求失败"),
      },
    );
  }

  const rows = query.data?.groups ?? [];
  const labelOf = (key: string) => permissions.find((item) => item.key === key)?.label ?? key;
  const permissionGroups = (["基础", "站内", "后台"] as const)
    .map((category) => ({
      category,
      items: permissions.filter((item) => item.category === category),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={openCreate}>
          新建权限组
        </Button>
      </div>

      {notice ? <Banner variant="success" title={notice} className="mt-3" /> : null}

      {query.isPending ? (
        <Skeleton className="mt-4 h-40 w-full" />
      ) : rows.length === 0 ? (
        <EmptyState title="还没有权限组" className="mt-4" />
      ) : (
        <div className="mt-4 overflow-hidden rounded-sm border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>组</TableHead>
                <TableHead>权限</TableHead>
                <TableHead>成员</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((group) => (
                <TableRow key={group.id}>
                  <TableCell>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-sm font-medium">{group.name}</p>
                        {group.isBuiltin ? (
                          <Badge variant="primary" size="sm">主组</Badge>
                        ) : null}
                      </div>
                      <p className="font-mono text-2xs text-subtle-foreground">{group.slug}</p>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {group.permissions.length === 0 ? (
                        <span className="text-2xs text-subtle-foreground">无</span>
                      ) : (
                        group.permissions.map((key) => (
                          <Badge key={key} variant="outline" size="sm">
                            {labelOf(key)}
                          </Badge>
                        ))
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-2xs tabular-nums">{group.memberCount}</span>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="ghost" size="xs" onClick={() => openEdit(group)}>
                        编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          setError(null);
                          setSelection(null);
                          setMemberQuery("");
                          setMemberGroup(group);
                        }}
                      >
                        成员
                      </Button>
                      {group.isBuiltin ? null : (
                        <Button
                          variant="ghost"
                          size="xs"
                          className="text-destructive-strong"
                          onClick={() => setPendingDelete(group)}
                        >
                          删除
                        </Button>
                      )}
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
            <DialogTitle>{editing ? "编辑权限组" : "新建权限组"}</DialogTitle>
          </DialogHeader>
          {error ? <Banner variant="destructive" title="没能保存">{error}</Banner> : null}
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="group-slug">标识</FieldLabel>
                <Input
                  id="group-slug"
                  value={draft.slug}
                  disabled={editing?.isBuiltin === true}
                  onInput={(event) =>
                    setDraft({ ...draft, slug: (event.target as HTMLInputElement).value })
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="group-name">名称</FieldLabel>
                <Input
                  id="group-name"
                  value={draft.name}
                  onInput={(event) =>
                    setDraft({ ...draft, name: (event.target as HTMLInputElement).value })
                  }
                />
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="group-description">说明</FieldLabel>
              <Input
                id="group-description"
                value={draft.description}
                onInput={(event) =>
                  setDraft({ ...draft, description: (event.target as HTMLInputElement).value })
                }
              />
            </Field>
            <div className="space-y-2">
              <p className="text-sm font-medium">权限</p>
              {permissionGroups.map((group) => (
                <div key={group.category} className="space-y-1.5">
                  <p className="text-2xs text-subtle-foreground">
                    {group.category}
                  </p>
                  {group.items.map((permission) => (
                    <label
                      key={permission.key}
                      className="flex cursor-pointer items-start gap-2 rounded-sm border border-border px-3 py-2"
                    >
                      <Checkbox
                        checked={draft.permissions.includes(permission.key)}
                        onCheckedChange={(checked) => toggleDraftPermission(permission.key, checked === true)}
                      />
                      <div className="min-w-0">
                        <p className="text-sm">{permission.label}</p>
                        <p className="text-2xs text-subtle-foreground">{permission.description}</p>
                      </div>
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCreating(false)}>
              取消
            </Button>
            <Button variant="primary" size="sm" onClick={saveGroup} disabled={saving}>
              {saving ? "保存中" : "保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={memberGroup !== null}
        onOpenChange={(open) => {
          if (!open) {
            setMemberGroup(null);
            setSelection(null);
            setMemberQuery("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{memberGroup ? memberGroup.name + " · 成员" : "成员"}</DialogTitle>
          </DialogHeader>
          {error ? <Banner variant="destructive" title="没能保存">{error}</Banner> : null}
          <Field>
            <FieldLabel htmlFor="group-member-search">搜索成员</FieldLabel>
            <Input
              id="group-member-search"
              value={memberQuery}
              onInput={(event) => setMemberQuery((event.target as HTMLInputElement).value)}
            />
          </Field>
          <div className="mt-3 max-h-64 space-y-1 overflow-y-auto">
            {(search.data?.users ?? []).map((item: AdminUserItem) => (
              <label
                key={item.id}
                className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 transition-colors hover:bg-card-hover"
              >
                <Checkbox
                  checked={selected.includes(item.id)}
                  onCheckedChange={() => toggleMember(item.id)}
                />
                <span className="text-sm">{item.displayName}</span>
                <span className="font-mono text-2xs text-subtle-foreground">@{item.handle}</span>
              </label>
            ))}
            {search.data && search.data.users.length === 0 ? (
              <p className="px-2 py-1.5 text-2xs text-subtle-foreground">没有匹配的成员</p>
            ) : null}
          </div>
          <div className="mt-3 border-t border-border pt-3">
            <p className="font-mono text-2xs tabular-nums text-subtle-foreground">
              已选 {selected.length} 人
            </p>
            <div className="mt-2 flex flex-wrap gap-1">
              {(members.data?.members ?? [])
                .filter((item: GroupMemberItem) => selected.includes(item.id))
                .map((item: GroupMemberItem) => (
                  <Badge key={item.id} variant="outline" size="sm">
                    {item.handle}
                  </Badge>
                ))}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setMemberGroup(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={saveMembers}
              disabled={setMembers.isPending}
            >
              {setMembers.isPending ? "保存中" : "保存成员"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="删除这个权限组？"
        description="组里的成员会失去这个组带来的权限。"
        tone="destructive"
        loading={deleteGroup.isPending}
        onConfirm={() => {
          if (!pendingDelete) return;
          deleteGroup.mutate(pendingDelete.id, {
            onSuccess: () => {
              setPendingDelete(null);
              setNotice("权限组已删除");
            },
            onError: (e) => setError(e instanceof ApiError ? e.message : "网络请求失败"),
          });
        }}
      />
    </div>
  );
}