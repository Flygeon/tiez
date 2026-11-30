import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, metricsDaily, posts, threads, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";
import {
  METRICS_BACKFILL_DAYS,
  ensureRecentDays,
  startMetricsJob,
} from "../apps/api/src/jobs/metrics-daily.ts";

/** 每日指标：日报任务要幂等、冷启动补齐最近 N 天、今天必须重算；不 mock 时钟。 */

const PASSWORD = "test-password-12345";
const HANDLE = "mj_owner";

let app;
let boardId = "";
let ownerId = "";

/** 清场：先删本文件写的主题与楼层，再软删账号腾出 handle / email 唯一键。 */
async function cleanup() {
  const uid = "(select id from users where handle like 'mj\\_%')";
  await db.execute(sql.raw("delete from posts where author_id in " + uid));
  await db.execute(sql.raw("delete from threads where author_id in " + uid));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 'mj\\_%'"
  ));
}

/** 今天的日期（UTC）。与任务内部用的是同一个口径。 */
function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

async function rowCount() {
  const result = await db.execute(sql.raw("select count(*)::int as n from metrics_daily"));
  return Number(result.rows[0].n);
}

before(async () => {
  const reachable = await pingDb();
  assert.ok(reachable, "测试需要数据库；请先 npm run db:migrate");

  app = await buildServer();
  await app.ready();
  await cleanup();

  const boardRows = await db.select({ id: boards.id }).from(boards).limit(1);
  boardId = boardRows[0]?.id ?? "";
  assert.ok(boardId, "测试需要至少一个板块；请先 npm run db:seed");

  const passwordHash = await hashPassword(PASSWORD);
  const inserted = await db
    .insert(users)
    .values({
      handle: HANDLE,
      displayName: HANDLE,
      email: HANDLE + "@test.invalid",
      passwordHash,
    })
    .returning({ id: users.id });
  ownerId = inserted[0].id;

  // 今天写一条主题 + 两层楼 —— 任务必须把它算进「今天」的 new_threads / new_posts。
  const threadRows = await db
    .insert(threads)
    .values({
      boardId,
      authorId: ownerId,
      title: "度量任务测试主题",
      bodyMd: "",
      bodyHtml: "",
    })
    .returning({ id: threads.id });
  const threadId = threadRows[0].id;
  await db.insert(posts).values([
    { threadId, authorId: ownerId, floor: 1, bodyMd: "一楼", bodyHtml: "<p>一楼</p>", bodyText: "一楼" },
    { threadId, authorId: ownerId, floor: 2, bodyMd: "二楼", bodyHtml: "<p>二楼</p>", bodyText: "二楼" },
  ]);
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("每日指标：补算", () => {
  test("第一次调用补满最近 N 天（含今天），随后重复调用行数不变", async () => {
    /** 先删窗口内快照制造冷启动，否则「补齐」会因行已存在而空跑。 */
    const from = daysAgoStr(todayUtc(), METRICS_BACKFILL_DAYS - 1);
    await db.execute(sql.raw(
      `delete from metrics_daily where day >= '${from}'::date and day <= '${todayUtc()}'::date`
    ));
    const before = await rowCount();

    const first = await ensureRecentDays();
    assert.equal(first.computed.length, METRICS_BACKFILL_DAYS, "冷启动时 N 天要全部写入");
    assert.equal(first.skipped, 0, "冷启动没有可跳过的日子");

    const afterFirst = await rowCount();
    assert.equal(afterFirst, before + METRICS_BACKFILL_DAYS, "行数应增加 N 行");

    // 最近 N 天（含今天）都得有行。
    for (let i = 0; i < METRICS_BACKFILL_DAYS; i += 1) {
      const day = daysAgoStr(todayUtc(), i);
      const rows = await db
        .select({ day: metricsDaily.day })
        .from(metricsDaily)
        .where(sql`${metricsDaily.day} = ${day}::date`);
      assert.equal(rows.length, 1, day + " 应有快照");
    }

    /** 幂等：再跑一次行数不变，第一次已写的行被跳过，只有今天重算。 */
    const second = await ensureRecentDays();
    assert.deepEqual(second.computed, [todayUtc()], "重复调用只重算今天");
    assert.equal(second.skipped, METRICS_BACKFILL_DAYS - 1);
    assert.equal(await rowCount(), afterFirst, "连跑两次，metrics_daily 行数必须不变");
  });

  test("今天的数据会被重算，改错的数会被真实值盖回去", async () => {
    const today = todayUtc();

    // 故意写一个一眼能认出来的错值。
    await db.execute(sql.raw(
      `update metrics_daily set new_posts = 999999 where day = '${today}'::date`
    ));
    const wrong = await db.execute(sql.raw(
      `select new_posts from metrics_daily where day = '${today}'::date`
    ));
    assert.equal(Number(wrong.rows[0].new_posts), 999999, "错值要真的写进去了");

    const result = await ensureRecentDays();
    assert.ok(result.computed.includes(today), "今天必须在重算名单里");

    /** 重算值要等于按真实数据算出的值，不能写死数字。 */
    const fixed = await db.execute(sql.raw(
      `select new_posts from metrics_daily where day = '${today}'::date`
    ));
    const actual = Number(fixed.rows[0].new_posts);
    assert.notEqual(actual, 999999, "今天必须被重算，错值要被覆盖");
    assert.ok(actual >= 2, "本文件今天写了两层楼，至少 2 条");
  });
});

describe("每日指标：调度器", () => {
  test("nextRun 在未来，stop() 之后不再运行", async () => {
    const messages = [];
    const job = startMetricsJob((message) => messages.push(message));

    try {
      const nextRun = job.nextRun;
      assert.ok(nextRun instanceof Date, "nextRun 应是 Date");
      assert.ok(nextRun.getTime() > Date.now(), "nextRun 必须在未来：" + String(nextRun));

      /** 下一次运行须在未来且不超过一小时，确认 cron 表达式真的生效。 */
      const gapMs = nextRun.getTime() - Date.now();
      assert.ok(gapMs > 0 && gapMs <= 60 * 60 * 1000 + 1000, "应在一小时内触发，实际 " + gapMs + "ms");

      /** 启动补算是后台跑的，等日志吐出来再停，避免 closeDb 撞上写库。 */
      const started = await waitFor(
        () => messages.some((message) => message.includes("启动补算")),
      );
      assert.ok(started, "启动时应立刻补算一次，实际日志：" + JSON.stringify(messages));
    } finally {
      /** 必须 stop，否则定时器让 node --test 不退出；放 finally 保证失败也停。 */
      job.stop();
    }

    assert.strictEqual(job.nextRun, null, "stop 之后没有下一次运行");
  });
});

/** 轮询到条件成立为止（最多 5 秒）。等后台任务落地用，不引入 mock 时钟。 */
async function waitFor(predicate) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return predicate();
}

/** 把 YYYY-MM-DD 往前推 n 天（UTC）。测试自己算日期，不碰任务内部的私有函数。 */
function daysAgoStr(day, n) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - n);
  return date.toISOString().slice(0, 10);
}
