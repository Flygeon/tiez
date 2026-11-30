import {
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  Segmented,
  SegmentedItem,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@flygeon/design-system";
import { Award, Check, ChevronRight, Minus, ShieldCheck, Sparkles, UserCheck } from "lucide-react";
import { useLocation } from "preact-iso";
import { useState } from "react";
import { useProgressionMatrix } from "@/features/progression/queries";
import { useSession } from "@/features/auth/session";

export function TrustMatrixScreen() {
  const { route } = useLocation();
  const { user } = useSession();
  const matrix = useProgressionMatrix();
  const [mobileLevel, setMobileLevel] = useState<string | null>(null);

  if (matrix.isPending) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="mt-4 h-96 w-full" />
      </div>
    );
  }

  if (matrix.isError || !matrix.data) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-6">
        <Banner variant="destructive" title="没能加载信任等级矩阵" />
      </div>
    );
  }

  const { viewerLevel, levels, groups } = matrix.data;
  const columns = [
    { key: "guest", level: null as number | null, name: "游客", description: "未登录" },
    ...levels.map((l) => ({
      key: String(l.level),
      level: l.level,
      name: l.name,
      description: l.minPoints > 0 ? `${l.minPoints} 积分起` : l.description || "注册即有",
    })),
  ];
  const selectedMobileLevel = mobileLevel ?? String(viewerLevel ?? levels[0]?.level ?? "guest");
  const selectedColumn = columns.find((column) => column.key === selectedMobileLevel) ?? columns[0];

  function renderCell(raw: string | undefined) {
    if (!raw || raw === "no") {
      return <Minus className="mx-auto size-4 text-subtle-foreground" aria-label="不支持" />;
    }
    if (raw === "yes") {
      return <Check className="mx-auto size-4 text-success-strong" aria-label="支持" />;
    }
    return <span className="text-xs font-medium text-foreground">{raw}</span>;
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-5 md:px-6 md:py-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">信任等级与权限</h1>
        </div>
        <Segmented value="matrix" onValueChange={(v) => { if (v === "center") route("/trust"); }} className="w-full sm:w-auto">
          <SegmentedItem value="matrix">等级权限</SegmentedItem>
          <SegmentedItem value="center">任务与成就</SegmentedItem>
        </Segmented>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Check className="size-3.5 text-success-strong" />
          可以
        </span>
        <span className="inline-flex items-center gap-1">
          <Minus className="size-3.5 text-subtle-foreground" />
          不可以
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-3 rounded-xs bg-success-subtle border border-success" />
          从这一级开始开放或放宽
        </span>
      </div>

      <div className="mt-4 md:hidden">
        <Segmented value={selectedMobileLevel} onValueChange={setMobileLevel} className="w-full">
          {columns.map((column) => (
            <SegmentedItem key={column.key} value={column.key}>
              {column.name}
            </SegmentedItem>
          ))}
        </Segmented>
        <div className="mt-3 flex items-center justify-between border-b border-border pb-3">
          <div>
            <h2 className="text-lg font-semibold text-foreground">{selectedColumn.name}</h2>
            <p className="text-xs text-muted-foreground">{selectedColumn.description}</p>
          </div>
          {String(viewerLevel ?? "guest") === selectedColumn.key ? (
            <Badge variant="outline" size="sm">当前等级</Badge>
          ) : null}
        </div>
        <div className="divide-y divide-border">
          {groups.map((group) => (
            <section key={group.id} className="py-3">
              <h3 className="mb-2 text-xs font-semibold text-muted-foreground">{group.title}</h3>
              <div className="flex flex-col">
                {group.rows.map((row) => (
                  <div key={row.id} className="flex items-start justify-between gap-4 py-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">{row.label}</p>
                      {row.hint ? <p className="mt-0.5 text-2xs text-subtle-foreground">{row.hint}</p> : null}
                    </div>
                    <span className="shrink-0 text-right">{renderCell(row.cells[selectedColumn.key])}</span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>

      <Card className="mt-3 hidden overflow-hidden md:block">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-44">权限项</TableHead>
                {columns.map((col) => {
                  const isMine =
                    (col.level === null && !user) ||
                    (col.level !== null && viewerLevel === col.level);
                  return (
                    <TableHead
                      key={col.key}
                      className={
                        "min-w-28 text-center align-top " +
                        (isMine ? "bg-primary text-primary-foreground" : "")
                      }
                    >
                      <div className="flex flex-col items-center gap-1 py-2">
                        {col.level === null ? (
                          <UserCheck className="size-4" />
                        ) : (
                          <ShieldCheck className="size-4" />
                        )}
                        <span className="text-sm font-semibold">{col.name}</span>
                        <span
                          className={
                            "text-2xs font-normal " +
                            (isMine ? "text-primary-foreground opacity-90" : "text-muted-foreground")
                          }
                        >
                          {col.description}
                        </span>
                        {isMine ? (
                          <Badge variant="outline" size="sm" className="mt-1 bg-card text-foreground">
                            当前等级
                          </Badge>
                        ) : null}
                      </div>
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((group) => (
                <>
                  <TableRow key={`group-${group.id}`} className="bg-surface-muted">
                    <TableCell
                      colSpan={columns.length + 1}
                      className="font-mono text-2xs font-semibold text-muted-foreground"
                    >
                      {group.title}
                    </TableCell>
                  </TableRow>
                  {group.rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>
                        <p className="text-sm font-medium text-foreground">{row.label}</p>
                        {row.hint ? (
                          <p className="text-2xs text-subtle-foreground">{row.hint}</p>
                        ) : null}
                      </TableCell>
                      {columns.map((col) => {
                        const isMine =
                          (col.level === null && !user) ||
                          (col.level !== null && viewerLevel === col.level);
                        const isHighlight =
                          col.level !== null &&
                          row.highlightFrom !== undefined &&
                          col.level === row.highlightFrom;
                        const cellClass = isHighlight
                          ? "bg-success-subtle text-center"
                          : isMine
                            ? "bg-primary-subtle text-center"
                            : "text-center";
                        return (
                          <TableCell key={col.key} className={cellClass}>
                            {renderCell(row.cells[col.key])}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <Card className="transition-colors hover:bg-accent">
          <CardContent className="flex items-center justify-between gap-3 py-4">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                <Sparkles className="size-4 text-primary-strong" />
                任务与成就
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                完成每日与每周任务，查看升级条件与解锁成就徽章
              </p>
            </div>
            <Button variant="ghost" size="icon-sm" onClick={() => route("/trust")} aria-label="前往任务与成就">
              <ChevronRight />
            </Button>
          </CardContent>
        </Card>
        <Card className="transition-colors hover:bg-accent">
          <CardContent className="flex items-center justify-between gap-3 py-4">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                <Award className="size-4 text-primary-strong" />
                {user ? "我的主页" : "登录账号"}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {user ? "查看个人主页展示的精选成就徽章" : "登录后可累计任务进度与解锁社区成就"}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => route(user ? `/u/${user.handle}` : "/login")}
              aria-label="前往"
            >
              <ChevronRight />
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
