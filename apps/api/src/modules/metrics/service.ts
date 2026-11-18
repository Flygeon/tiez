import { and, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { boards, threads } from "../../db/schema.ts";
import { forbidden, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { computeHealth, type HealthResult } from "./health.ts";
import { hasGrant } from "../admin/privileges-repo.ts";
import { computeDay, readRange, upsertDay, type MetricsRow } from "./repo.ts";

/**
 * 度量的业务逻辑。
 *
 * 只有维护者能看：这些数字包含「沉默率」「治理负载」，
 * 是给做决策的人看的，不是公共看板。
 */

async function assertModerator(user: SessionUser): Promise<void> {
  if (await hasGrant(user.id, "moderate")) return;
  throw forbidden("需要维护者权限");
}

export type Range = "7d" | "30d" | "90d";

const RANGE_DAYS: Record<Range, number> = { "7d": 7, "30d": 30, "90d": 90 };

/** 把 YYYY-MM-DD 往前推 n 天。用 UTC 计算，避免本地时区把日期推错一天。 */
function daysAgo(day: string, n: number): string {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function parseRange(raw: string | undefined): Range {
  if (raw === "7d" || raw === "30d" || raw === "90d") return raw;
  return "30d";
}

/** 区间内的合计。比率用「合计后的分子分母」，不是逐日比率取平均。 */
function aggregate(rows: MetricsRow[]) {
  const sum = (pick: (row: MetricsRow) => number) => rows.reduce((acc, row) => acc + pick(row), 0);
  const newThreads = sum((r) => r.newThreads);
  const repliedThreads = sum((r) => r.repliedThreads);
  const solvedThreads = sum((r) => r.solvedThreads);
  const newPosts = sum((r) => r.newPosts);
  const activeUserDays = sum((r) => r.activeUsers);

  /**
   * 中位数再取中位数是近似，但这里没有原始样本可用了。
   * 取有数据那几天的中位数的中位数，是个明确标注的近似 ——
   * 要看准确值请用 series 端点看逐日。
   */
  const medians = rows
    .map((r) => r.medianFirstReplyMinutes)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  const medianFirstReplyMinutes =
    medians.length === 0 ? null : (medians[Math.floor(medians.length / 2)] ?? null);

  return {
    newThreads,
    newPosts,
    repliedThreads,
    solvedThreads,
    activeUserDays,
    medianFirstReplyMinutes,
    replyRate: newThreads === 0 ? null : repliedThreads / newThreads,
    solveRate: newThreads === 0 ? null : solvedThreads / newThreads,
  };
}

export interface OverviewResponse {
  range: Range;
  days: number;
  hasData: boolean;
  totals: {
    newThreads: number;
    newPosts: number;
    activeUserDays: number;
    repliedThreads: number;
    solvedThreads: number;
    medianFirstReplyMinutes: number | null;
  };
  rates: { replyRate: number | null; solveRate: number | null; silentRate: number | null };
  health: HealthResult;
  /** 与上一个等长区间对比。没有上一区间数据时为 null。 */
  previous: { newThreads: number; newPosts: number; activeUserDays: number } | null;
}

export async function getOverview(
  user: SessionUser,
  params: { range?: string },
): Promise<OverviewResponse> {
  await assertModerator(user);

  const range = parseRange(params.range);
  const days = RANGE_DAYS[range];
  const to = todayUtc();
  const from = daysAgo(to, days - 1);

  const rows = await readRange(from, to);
  const agg = aggregate(rows);

  /**
   * 沉默率 = 0 回复主题占比。
   *
   * spec 定义的是「0 回复且超过 7 天」，但快照只存了每日聚合，
   * 没有主题年龄维度。这里用 1 - 回复率 作为及时版本，
   * 含义一致（没人接的提问占比），差别只在时间窗口。
   */
  const silentRate = agg.replyRate === null ? null : 1 - agg.replyRate;

  const health = computeHealth({
    replyRate: agg.replyRate,
    medianFirstReplyMinutes: agg.medianFirstReplyMinutes,
    solveRate: agg.solveRate,
    silentRate,
  });

  const prevTo = daysAgo(from, 1);
  const prevFrom = daysAgo(prevTo, days - 1);
  const prevRows = await readRange(prevFrom, prevTo);
  const prevAgg = prevRows.length === 0 ? null : aggregate(prevRows);

  return {
    range,
    days,
    hasData: rows.length > 0,
    totals: {
      newThreads: agg.newThreads,
      newPosts: agg.newPosts,
      activeUserDays: agg.activeUserDays,
      repliedThreads: agg.repliedThreads,
      solvedThreads: agg.solvedThreads,
      medianFirstReplyMinutes: agg.medianFirstReplyMinutes,
    },
    rates: { replyRate: agg.replyRate, solveRate: agg.solveRate, silentRate },
    health,
    previous: prevAgg
      ? {
          newThreads: prevAgg.newThreads,
          newPosts: prevAgg.newPosts,
          activeUserDays: prevAgg.activeUserDays,
        }
      : null,
  };
}

const SERIES_METRICS = [
  "newThreads",
  "newPosts",
  "activeUsers",
  "repliedThreads",
  "solvedThreads",
] as const;

export type SeriesMetric = (typeof SERIES_METRICS)[number];

export interface SeriesResponse {
  metric: SeriesMetric;
  range: Range;
  points: Array<{ day: string; value: number; delta: number | null }>;
}

export async function getSeries(
  user: SessionUser,
  params: { metric?: string; range?: string },
): Promise<SeriesResponse> {
  await assertModerator(user);

  const metric = (params.metric ?? "activeUsers") as SeriesMetric;
  if (!SERIES_METRICS.includes(metric)) {
    throw validationFailed("不支持的指标", [
      { field: "metric", message: `只能是 ${SERIES_METRICS.join(" / ")}` },
    ]);
  }

  const range = parseRange(params.range);
  const days = RANGE_DAYS[range];
  const to = todayUtc();
  const from = daysAgo(to, days - 1);

  const rows = await readRange(from, to);
  const points = rows.map((row, index) => ({
    day: row.day,
    value: row[metric],
    // 第一天的 delta 是 null：没有前一天可比，显示 0 会让人以为「持平」。
    delta: index === 0 ? null : row[metric] - (rows[index - 1]?.[metric] ?? 0),
  }));

  return { metric, range, points };
}

export interface BoardsResponse {
  boards: Array<{
    slug: string;
    name: string;
    newThreads: number;
    repliedThreads: number;
    replyRate: number | null;
    silentRate: number | null;
  }>;
}

export async function getBoardMetrics(
  user: SessionUser,
  params: { range?: string },
): Promise<BoardsResponse> {
  await assertModerator(user);

  const range = parseRange(params.range);
  const days = RANGE_DAYS[range];
  const to = todayUtc();
  const from = daysAgo(to, days - 1);

  /**
   * 按板块实时算而不是读 metrics_daily：快照表是站点级聚合，没有板块维度。
   * 加维度等于把主键变成 (day, board_id)，而板块对比只在打开 /insights 时
   * 看一次 —— 实时算更简单，也不用为它维护另一条采集链路。
   */
  const rows = await db
    .select({
      slug: boards.slug,
      name: boards.name,
      newThreads: sql<number>`count(${threads.id})::int`,
      replied: sql<number>`count(${threads.id}) filter (where exists (
        select 1 from posts p
        where p.thread_id = ${threads.id}
          and p.floor > 1
          and p.author_id <> ${threads.authorId}
          and p.state = ${"visible"}
      ))::int`,
    })
    .from(boards)
    .leftJoin(
      threads,
      and(
        eq(threads.boardId, boards.id),
        sql`${threads.createdAt} >= ${from}::date`,
        /**
         * interval 后面**不能**用占位符：Postgres 的 grammar 只接受字面量，
         * 绑定参数会生成 `interval $4`，直接 syntax error。
         * 所以这里的 '1 day' 必须是拼进 SQL 的字面量 —— 它不是用户输入，
         * 是我们自己的常量，不存在注入面。
         */
        sql`${threads.createdAt} < (${to}::date + interval '1 day')`,
      ),
    )
    .groupBy(boards.slug, boards.name)
    .orderBy(boards.slug);

  return {
    boards: rows.map((row) => {
      const replyRate = row.newThreads === 0 ? null : row.replied / row.newThreads;
      return {
        slug: row.slug,
        name: row.name,
        newThreads: row.newThreads,
        repliedThreads: row.replied,
        replyRate,
        silentRate: replyRate === null ? null : 1 - replyRate,
      };
    }),
  };
}

/** 重算某一天。给运维脚本与 /metrics/recompute 用。 */
export async function recomputeDay(user: SessionUser, day: string): Promise<MetricsRow> {
  await assertModerator(user);
  /**
   * 正则通过不代表日期存在：2026-13-99 完全符合 \d{4}-\d{2}-\d{2}。
   * 不校验真伪就直接交给 Postgres，会得到一条 500「服务器出错了」——
   * 而它其实是用户输入问题，应该是 422。
   * 用 Date 回环比对：不合法的日期会被规范化成别的值，比一下就知道。
   */
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw validationFailed("day 必须是 YYYY-MM-DD", [{ field: "day", message: "格式不正确" }]);
  }
  const parsed = new Date(day + "T00:00:00Z");
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
    throw validationFailed("day 不是一个真实存在的日期", [
      { field: "day", message: "例如 2026-11-14" },
    ]);
  }
  const row = await computeDay(day);
  await upsertDay(row);
  return row;
}

/** 补齐最近 n 天。启动时跑一次，让 /insights 立刻有数据。 */
export async function backfill(days: number): Promise<number> {
  let count = 0;
  const today = todayUtc();
  for (let i = 0; i < days; i += 1) {
    const day = daysAgo(today, i);
    const row = await computeDay(day);
    await upsertDay(row);
    count += 1;
  }
  return count;
}