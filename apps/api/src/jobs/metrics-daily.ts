import { Cron } from "croner";
import { computeDay, readRange, upsertDay } from "../modules/metrics/repo.ts";

/** 唯一写入点是 repo.ts 的 upsertDay，没有本任务时只由 POST /api/metrics/recompute 触发 */

/** 窗口取 30 天：健康分依赖四周数据，少于 28 天 replyRate 那几项就是拿半截样本算的 */
export const METRICS_BACKFILL_DAYS = 30;

/** 当天日期（UTC）。用 UTC 而不是本地时区：算错了会让同一天被写成两天。 */
function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/** 把 YYYY-MM-DD 往前推 n 天。UTC 计算，避免本地时区把日期推错一天。 */
function daysAgo(day: string, n: number): string {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - n);
  return date.toISOString().slice(0, 10);
}

export interface MetricsJob {
  stop(): void;
  nextRun: Date | null;
}

/** croner 里注册的名字，也是测试与运维找得到这个任务的唯一入口。 */
const JOB_NAME = "metrics-daily";

/** 今天一律重算（当天数据还在增长），其余日子只算缺失的：历史日源数据不再变，空跑也保证幂等 */
export async function ensureRecentDays(
  days = METRICS_BACKFILL_DAYS,
  today = todayUtc(),
): Promise<{ computed: string[]; skipped: number }> {
  const from = daysAgo(today, days - 1);
  const existing = new Set((await readRange(from, today)).map((row) => row.day));

  const computed: string[] = [];
  let skipped = 0;

  for (let i = 0; i < days; i += 1) {
    const day = daysAgo(today, i);
    if (day !== today && existing.has(day)) {
      skipped += 1;
      continue;
    }
    await upsertDay(await computeDay(day));
    computed.push(day);
  }

  return { computed, skipped };
}

/** 只在 server.ts 的 main() 里调用：buildServer 被测试 import 时起定时器会让 node --test 跑完不退出 */
export function startMetricsJob(
  log: (message: string) => void = (message) => console.error(message),
): MetricsJob {
  const runOnce = async (reason: string): Promise<void> => {
    try {
      const result = await ensureRecentDays();
      log(
        `[metrics-daily] ${reason}：写入 ${result.computed.length} 天，跳过 ${result.skipped} 天`,
      );
    } catch (error) {
      log(
        `[metrics-daily] ${reason}失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };

  const cron = new Cron(
    "0 * * * *",
    {
      name: JOB_NAME,
      // 按 UTC 整点触发：computeDay 全部以 UTC 自然日切分，两者必须同一个时钟。
      timezone: "UTC",
      /** 上一轮没跑完就跳过这一轮：并发会同时算同一天，结果一样但白占连接池 */
      protect: true,
      catch: (error) => {
        log(
          `[metrics-daily] 定时触发出错：${error instanceof Error ? error.message : String(error)}`,
        );
      },
    },
    async () => {
      await runOnce("每小时重算");
    },
  );

  // 启动先补一次：不等下一个整点，让 /insights 立刻有数据。
  void runOnce("启动补算");

  return {
    stop() {
      cron.stop();
    },
    get nextRun() {
      return cron.nextRun();
    },
  };
}
