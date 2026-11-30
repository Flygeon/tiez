import { useState } from "react";
import {
  Badge,
  Banner,
  LineChart,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Progress,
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
import { useLocation } from "preact-iso";
import { ApiError } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import {
  useMetricsBoards,
  useMetricsOverview,
  useMetricsSeries,
  type MetricsRange,
} from "@/features/search/queries";
import type { SeriesMetric } from "@/lib/types";

/** 度量看板只做数字卡、逐日表格与进度条，不引图表：折线图那点趋势不值得开第二个视觉来源 */

const RANGES: Array<{ value: MetricsRange; label: string }> = [
  { value: "7d", label: "7 天" },
  { value: "30d", label: "30 天" },
  { value: "90d", label: "90 天" },
];

const SERIES_OPTIONS: Array<{ value: SeriesMetric; label: string }> = [
  { value: "activeUsers", label: "活跃用户" },
  { value: "newThreads", label: "新主题" },
  { value: "newPosts", label: "新楼层" },
  { value: "repliedThreads", label: "被回复主题" },
  { value: "solvedThreads", label: "已解决" },
];

function percent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${Math.round(value * 100)}%`;
}

/** 与上一区间比的差额。没有上一区间数据时显示「—」而不是 0。 */
function Delta({ current, previous }: { current: number; previous: number | null | undefined }) {
  if (previous === null || previous === undefined) {
    return <span className="font-mono text-2xs text-subtle-foreground">—</span>;
  }
  const diff = current - previous;
  if (diff === 0) {
    return (
      <Badge variant="outline" size="sm">
        持平
      </Badge>
    );
  }
  return (
    <Badge variant={diff > 0 ? "success" : "warning"} size="sm">
      {diff > 0 ? "+" : ""}
      {diff}
    </Badge>
  );
}

function StatCard({
  title,
  value,
  hint,
}: {
  title: string;
  value: string;
  hint: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="font-mono text-3xl tabular-nums">{value}</p>
        <div className="mt-1 flex items-center gap-1.5 text-2xs text-muted-foreground">{hint}</div>
      </CardContent>
    </Card>
  );
}

export function InsightsScreen() {
  const { user, isPending } = useSession();
  const { route } = useLocation();
  const [range, setRange] = useState<MetricsRange>("30d");
  const [metric, setMetric] = useState<SeriesMetric>("activeUsers");

  const isModerator = user?.capabilities.includes("moderate") === true;
  const enabled = Boolean(user) && isModerator;

  const overview = useMetricsOverview(range, enabled);
  const series = useMetricsSeries(range, metric, enabled);
  const boards = useMetricsBoards(range, enabled);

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
          title="度量看板仅对维护者开放"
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

  const data = overview.data;

  return (
    <div className="px-4 md:px-6 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">度量</h1>
        <div className="ml-auto">
          <Segmented value={range} onValueChange={(value) => setRange(value as MetricsRange)}>
            {RANGES.map((item) => (
              <SegmentedItem key={item.value} value={item.value}>
                {item.label}
              </SegmentedItem>
            ))}
          </Segmented>
        </div>
      </div>

      {overview.isError ? (
        <Banner variant="destructive" title="没能加载度量" className="mt-4">
          {overview.error instanceof ApiError ? overview.error.message : "请稍后再试"}
        </Banner>
      ) : null}

      {overview.isPending ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : null}

      {data && !data.hasData ? (
        <EmptyState
          className="mt-6"
          title="这段时间还没有数据"
          action={
            <span className="text-xs text-muted-foreground">
              指标每天算一次；新站第一天之后就会出现在这里
            </span>
          }
        />
      ) : null}

      {data && data.hasData ? (
        <>
          {/* 健康分：先给结论，再给分。维护者想知道「该做什么」，不是一个数字。 */}
          <Card className="mt-4">
            <CardHeader>
              <CardTitle>社区健康分</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-baseline gap-3">
                <span className="font-mono text-3xl tabular-nums">{data.health.score}</span>
                <span className="text-sm text-muted-foreground">{data.health.verdict}</span>
              </div>
              <Progress value={data.health.score} max={100} size="md" className="mt-3" />
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 font-mono text-2xs text-subtle-foreground">
                <span>基线 {data.health.breakdown.base}</span>
                <span>回复加分 +{data.health.breakdown.replyBonus}</span>
                <span>解决加分 +{data.health.breakdown.solveBonus}</span>
                <span>沉默扣分 −{data.health.breakdown.silencePenalty}</span>
                <span>首回复扣分 −{data.health.breakdown.firstReplyPenalty}</span>
              </div>
            </CardContent>
          </Card>

          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              title="新主题"
              value={String(data.totals.newThreads)}
              hint={
                <>
                  <Delta
                    current={data.totals.newThreads}
                    previous={data.previous?.newThreads}
                  />
                  <span>较上一区间</span>
                </>
              }
            />
            <StatCard
              title="新楼层"
              value={String(data.totals.newPosts)}
              hint={
                <>
                  <Delta
                    current={data.totals.newPosts}
                    previous={data.previous?.newPosts}
                  />
                  <span>较上一区间</span>
                </>
              }
            />
            <StatCard
              title="活跃用户·天"
              value={String(data.totals.activeUserDays)}
              hint={
                <>
                  <Delta
                    current={data.totals.activeUserDays}
                    previous={data.previous?.activeUserDays}
                  />
                  <span>较上一区间</span>
                </>
              }
            />
            <StatCard
              title="首回复中位数"
              value={
                data.totals.medianFirstReplyMinutes === null
                  ? "—"
                  : `${Math.round(data.totals.medianFirstReplyMinutes)} 分`
              }
              hint={<span>从发帖到有人回</span>}
            />
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <StatCard
              title="回复率"
              value={percent(data.rates.replyRate)}
              hint={<span>{data.totals.repliedThreads} / {data.totals.newThreads} 个主题有人接</span>}
            />
            <StatCard
              title="解决率"
              value={percent(data.rates.solveRate)}
              hint={<span>{data.totals.solvedThreads} 个主题有最佳答案</span>}
            />
            <StatCard
              title="沉默率"
              value={percent(data.rates.silentRate)}
              hint={<span>没有任何回复的主题占比</span>}
            />
          </div>

          {/* 逐日序列：用表格而不是图。差额那一列就是「趋势」。 */}
          <Card className="mt-3">
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>逐日</CardTitle>
                <div className="ml-auto">
                  <Segmented
                    value={metric}
                    onValueChange={(value) => setMetric(value as SeriesMetric)}
                  >
                    {SERIES_OPTIONS.map((item) => (
                      <SegmentedItem key={item.value} value={item.value}>
                        {item.label}
                      </SegmentedItem>
                    ))}
                  </Segmented>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {series.isPending ? <Skeleton className="h-32 w-full" /> : null}
              {series.data && series.data.points.length === 0 ? (
                <p className="text-sm text-muted-foreground">这段时间没有数据点。</p>
              ) : null}
              {series.data && series.data.points.length > 0 ? (
                <LineChart
                  className="mb-4"
                  valueLabel={SERIES_OPTIONS.find((item) => item.value === metric)?.label ?? ""}
                  points={series.data.points.map((point) => ({ label: point.day.slice(5), value: point.value }))}
                />
              ) : null}
              {series.data && series.data.points.length > 0 ? (
                <div className="overflow-hidden rounded-card border border-card-border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>日期</TableHead>
                        <TableHead>数值</TableHead>
                        <TableHead>较前一天</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {[...series.data.points].reverse().map((point) => (
                        <TableRow key={point.day}>
                          <TableCell className="font-mono text-2xs">{point.day}</TableCell>
                          <TableCell className="font-mono text-xs tabular-nums">
                            {point.value}
                          </TableCell>
                          <TableCell>
                            {point.delta === null ? (
                              <span className="text-2xs text-subtle-foreground">—</span>
                            ) : point.delta === 0 ? (
                              <Badge variant="outline" size="sm">
                                持平
                              </Badge>
                            ) : (
                              <Badge variant={point.delta > 0 ? "success" : "warning"} size="sm">
                                {point.delta > 0 ? "+" : ""}
                                {point.delta}
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* 板块对比：每行一个 Progress 表达回复率。 */}
          <Card className="mt-3">
            <CardHeader>
              <CardTitle>板块回复率</CardTitle>
            </CardHeader>
            <CardContent>
              {boards.isPending ? <Skeleton className="h-32 w-full" /> : null}
              {boards.data && boards.data.boards.length === 0 ? (
                <p className="text-sm text-muted-foreground">还没有板块数据。</p>
              ) : null}
              {boards.data && boards.data.boards.length > 0 ? (
                <div className="space-y-3">
                  {boards.data.boards.map((board) => (
                    <div key={board.slug}>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">{board.name}</span>
                        <span className="font-mono text-2xs tabular-nums text-subtle-foreground">
                          {board.repliedThreads}/{board.newThreads}
                        </span>
                        <span className="ml-auto font-mono text-2xs tabular-nums">
                          {percent(board.replyRate)}
                        </span>
                      </div>
                      <Progress
                        value={(board.replyRate ?? 0) * 100}
                        max={100}
                        size="sm"
                        className="mt-1"
                      />
                    </div>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}