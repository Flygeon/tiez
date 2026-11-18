import { useState } from "react";
import {
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  EmptyState,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { ApiError } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import {
  flattenAudit,
  flattenReports,
  useAdminUsers,
  useAuditLog,
  useDeleteUser,
  useReports,
  useResolveReport,
  useSetPostVisibility,
  useSetSuspension,
} from "@/features/search/queries";
import type { ReportItem, ReportStatus } from "@/lib/types";

/**
 * 治理台。
 *
 * 两个视角：举报队列（要处理的事）与审计日志（已经做过的事）。
 * 放同一屏而不是两个页面：处置完一条举报后紧接着就该能核对
 * 「刚才那一下记上了没有」，分屏会让这个复核变成两跳。
 */

const STATUS_LABEL: Record<ReportStatus, string> = {
  open: "待处理",
  accepted: "已接受",
  rejected: "已驳回",
};

const STATUS_VARIANT: Record<ReportStatus, "warning" | "success" | "outline"> = {
  open: "warning",
  accepted: "success",
  rejected: "outline",
};

function ReportRow({
  report,
  onResolve,
  onHide,
}: {
  report: ReportItem;
  onResolve: (id: string, status: "accepted" | "rejected") => void;
  onHide: (postId: string) => void;
}) {
  return (
    <TableRow>
      <TableCell className="whitespace-nowrap">
        <Badge variant={STATUS_VARIANT[report.status]} size="sm" dot>
          {STATUS_LABEL[report.status]}
        </Badge>
      </TableCell>
      <TableCell className="whitespace-nowrap font-mono text-2xs">{report.reason}</TableCell>
      <TableCell className="max-w-xs truncate">
        {report.thread ? (
          <a
            href={
              "/t/" +
              report.thread.id +
              (report.post ? "#floor-" + report.post.floor : "")
            }
            className="hover:underline"
          >
            {report.thread.title}
          </a>
        ) : (
          "—"
        )}
        {report.post ? (
          <span className="ml-1 font-mono text-2xs text-subtle-foreground">
            第 {report.post.floor} 楼
          </span>
        ) : null}
      </TableCell>
      <TableCell className="whitespace-nowrap font-mono text-2xs">
        @{report.reporter.handle}
      </TableCell>
      <TableCell className="max-w-xs truncate text-2xs text-muted-foreground">
        {report.detail ?? "—"}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        {report.status === "open" ? (
          <div className="flex items-center gap-1">
            {report.post ? (
              <Button variant="ghost" size="xs" onClick={() => onHide(report.post!.id)}>
                隐藏楼层
              </Button>
            ) : null}
            <Button variant="outline" size="xs" onClick={() => onResolve(report.id, "accepted")}>
              接受
            </Button>
            <Button variant="ghost" size="xs" onClick={() => onResolve(report.id, "rejected")}>
              驳回
            </Button>
          </div>
        ) : (
          <span className="text-2xs text-muted-foreground">{report.resolution ?? "—"}</span>
        )}
      </TableCell>
    </TableRow>
  );
}


/**
 * 用户处置面板。
 *
 * 两个动作的权限不同，界面上也要能看出来：
 *   封禁 —— 维护者即可，可逆（再点一次解封）
 *   删除 —— 仅管理员，且不可逆
 * 删除按钮只对管理员出现，而不是「所有人可见但点了报错」：
 * 后者会让维护者以为系统坏了。
 */
function UsersPanel({ selfId, isAdmin }: { selfId: string; isAdmin: boolean }) {
  const usersQuery = useAdminUsers({ q: "", role: "all", status: "all", offset: 0 }, true);
  const setSuspension = useSetSuspension();
  const deleteUser = useDeleteUser();

  const [pendingDelete, setPendingDelete] = useState<{ id: string; handle: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = usersQuery.data?.users ?? [];

  function toggleSuspend(id: string, suspended: boolean) {
    setError(null);
    setNotice(null);
    setSuspension.mutate(
      { userId: id, suspended },
      {
        onSuccess: () => setNotice(suspended ? "已禁言" : "已解除禁言"),
        onError: (e) => setError(e instanceof ApiError ? e.message : "操作失败，请重试"),
      },
    );
  }

  return (
    <div className="mt-4">
      {error ? (
        <Banner variant="destructive" title="操作没有完成" className="mb-3">
          {error}
        </Banner>
      ) : null}
      {notice ? <Banner variant="success" title={notice} className="mb-3" /> : null}

      {usersQuery.isPending ? <Skeleton className="h-32 w-full" /> : null}

      {rows.length > 0 ? (
        <div className="overflow-hidden rounded-card border border-card-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>成员</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>主题 / 楼层</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const suspended = row.status === "suspended";
                const isSelf = row.id === selfId;
                return (
                  <TableRow key={row.id}>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="text-sm font-medium">{row.displayName}</span>
                        <span className="font-mono text-2xs text-subtle-foreground">
                          @{row.handle}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={suspended ? "warning" : "success"} size="sm" dot>
                        {suspended ? "已禁言" : "正常"}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-2xs tabular-nums">
                      {row.threadCount} / {row.postCount}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        {/* 不能处置自己：把自己锁在外面需要另一个维护者来救。 */}
                        {isSelf ? (
                          <span className="text-2xs text-subtle-foreground">（你自己）</span>
                        ) : (
                          <>
                            <Button
                              variant="ghost"
                              size="xs"
                              disabled={setSuspension.isPending}
                              onClick={() => toggleSuspend(row.id, !suspended)}
                            >
                              {suspended ? "解除禁言" : "禁言"}
                            </Button>
                            {isAdmin ? (
                              <Button
                                variant="ghost"
                                size="xs"
                                disabled={deleteUser.isPending}
                                onClick={() => setPendingDelete({ id: row.id, handle: row.handle })}
                              >
                                删除
                              </Button>
                            ) : null}
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : null}

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title={pendingDelete ? `删除 @${pendingDelete.handle}？` : "删除账号"}
        description="这个动作不可撤销。有历史痕迹的账号会被注销并保留审计记录，没有痕迹的会被彻底删除。"
        confirmLabel="删除"
        tone="destructive"
        loading={deleteUser.isPending}
        onConfirm={() => {
          if (!pendingDelete) return;
          setError(null);
          deleteUser.mutate(
            { id: pendingDelete.id },
            {
              onSuccess: (result) => {
                setPendingDelete(null);
                setNotice(
                  result.mode === "hard"
                    ? "账号已彻底删除"
                    : "账号已注销，审计记录保留",
                );
              },
              onError: (e) => {
                setPendingDelete(null);
                setError(e instanceof ApiError ? e.message : "删除失败，请重试");
              },
            },
          );
        }}
      />
    </div>
  );
}

export function ModerationScreen() {
  const { user, isPending } = useSession();
  const { route } = useLocation();
  const [tab, setTab] = useState<"queue" | "audit" | "users">("queue");
  const [status, setStatus] = useState<ReportStatus | "all">("open");

  const isModerator = user?.capabilities.includes("moderate") === true;
  const reportsQuery = useReports(status);
  const reportPages = flattenReports(reportsQuery.data?.pages);
  const reports = reportPages.reports;

  const auditQuery = useAuditLog(Boolean(user) && isModerator && tab === "audit");
  const logs = flattenAudit(auditQuery.data?.pages).logs;

  const resolve = useResolveReport();
  const setVisibility = useSetPostVisibility();
  const [pendingHide, setPendingHide] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  function reportError(error: unknown) {
    setActionError(error instanceof ApiError ? error.message : "操作失败，请重试");
  }

  if (isPending) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-4 h-32 w-full" />
      </div>
    );
  }

  if (!isModerator) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Banner
          variant="info"
          title="治理台仅对维护者开放"
          action={
            <Button variant="primary" size="sm" onClick={() => route("/")}>
              回到首页
            </Button>
          }
        >
          {user ? "当前账号没有维护者权限" : "请先登录维护者账号"}
        </Banner>
      </div>
    );
  }

  return (
    <div className="px-4 md:px-6 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">治理台</h1>

      {actionError ? (
        <Banner variant="destructive" title="操作没有完成" className="mt-3">
          {actionError}
        </Banner>
      ) : null}

      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as "queue" | "audit" | "users")}
        className="mt-4"
      >
        <TabsList>
          <TabsTrigger value="queue">举报队列</TabsTrigger>
          <TabsTrigger value="users">用户处置</TabsTrigger>
          <TabsTrigger value="audit">审计日志</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === "users" ? (
        <UsersPanel selfId={user?.id ?? ""} isAdmin={user?.capabilities.includes("admin:users") === true} />
      ) : null}

      {tab === "queue" ? (
        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-2">
            {(["open", "accepted", "rejected", "all"] as const).map((value) => (
              <Button
                key={value}
                variant={status === value ? "primary" : "outline"}
                size="xs"
                onClick={() => setStatus(value)}
              >
                {value === "all" ? "全部" : STATUS_LABEL[value]}
              </Button>
            ))}
          </div>

          {reportsQuery.isPending ? <Skeleton className="mt-3 h-32 w-full" /> : null}

          {reportsQuery.isError ? (
            <Banner variant="destructive" title="没能加载举报队列" className="mt-3">
              {reportsQuery.error instanceof ApiError ? reportsQuery.error.message : "请稍后再试"}
            </Banner>
          ) : null}

          {reportsQuery.isSuccess && reports.length === 0 ? (
            <EmptyState className="mt-3" title="这个筛选下没有举报" />
          ) : null}

          {reports.length > 0 ? (
            <div className="mt-3 overflow-hidden rounded-card border border-card-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>状态</TableHead>
                    <TableHead>理由</TableHead>
                    <TableHead>目标</TableHead>
                    <TableHead>举报人</TableHead>
                    <TableHead>补充说明</TableHead>
                    <TableHead>操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reports.map((report) => (
                    <ReportRow
                      key={report.id}
                      report={report}
                      onResolve={(id, next) =>
                        resolve.mutate({ id, status: next }, { onError: reportError })
                      }
                      onHide={(postId) => setPendingHide(postId)}
                    />
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "audit" ? (
        <div className="mt-4">
          {auditQuery.isPending ? <Skeleton className="h-32 w-full" /> : null}
          {logs.length === 0 && auditQuery.isSuccess ? <EmptyState title="还没有审计记录" /> : null}
          {logs.length > 0 ? (
            <div className="overflow-hidden rounded-card border border-card-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>时间</TableHead>
                    <TableHead>动作</TableHead>
                    <TableHead>对象</TableHead>
                    <TableHead>操作者</TableHead>
                    <TableHead>变更</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {logs.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className="whitespace-nowrap font-mono text-2xs">
                        {new Date(log.createdAt).toLocaleString("zh-CN")}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-2xs">
                        {log.action}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-2xs text-subtle-foreground">
                        {log.targetType}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-2xs">
                        {log.actor ? "@" + log.actor.handle : "—"}
                      </TableCell>
                      <TableCell className="max-w-xs truncate font-mono text-2xs text-muted-foreground">
                        {log.after ? JSON.stringify(log.after) : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={pendingHide !== null}
        onOpenChange={(open) => {
          if (!open) setPendingHide(null);
        }}
        title="隐藏这个楼层？"
        description="隐藏后普通读者看不到正文，楼层号保留。这个动作会写入审计日志。"
        confirmLabel="隐藏"
        tone="destructive"
        loading={setVisibility.isPending}
        onConfirm={() => {
          if (!pendingHide) return;
          setVisibility.mutate(
            { postId: pendingHide, state: "hidden" },
            {
              onSuccess: () => setPendingHide(null),
              onError: (error) => {
                reportError(error);
                setPendingHide(null);
              },
            },
          );
        }}
      />
    </div>
  );
}