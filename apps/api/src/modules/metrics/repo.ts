import { and, gte, isNotNull, lte, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { metricsDaily, posts, reports, threads, users } from "../../db/schema.ts";

/**
 * 每日指标的计算与写入。
 *
 * 全部计算都用 SQL 的日期函数而不是在 JS 里遍历：
 * 一天的帖子量可能很大，拉回 Node 再算既慢又占内存；
 * 而且数据库的日期函数是唯一时钟，跨时区不会算错。
 */

export interface MetricsRow {
  day: string;
  newThreads: number;
  newPosts: number;
  newUsers: number;
  activeUsers: number;
  repliedThreads: number;
  solvedThreads: number;
  reportsOpened: number;
  reportsResolved: number;
  medianFirstReplyMinutes: number | null;
}

/** 未删除楼层的条件。重复出现在多处，抽出来避免写错。 */
function visiblePost() { return sql`${posts.state} <> 'deleted'`; }

/**
 * 算某一天的指标。
 *
 * day 传 YYYY-MM-DD。所有「当天」判断都按自然日切分，不是「最近 24 小时」——
 * 后者会让同一天的两次计算得到不同结果，破坏幂等。
 */
export async function computeDay(day: string): Promise<MetricsRow> {
  const start = sql`${day}::date`;
  const end = sql`(${day}::date + interval '1 day')`;

  const [threadRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(threads)
    .where(and(gte(threads.createdAt, start), sql`${threads.createdAt} < ${end}`));

  const [postRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(posts)
    .where(and(gte(posts.createdAt, start), sql`${posts.createdAt} < ${end}`, visiblePost()));

  const [userRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(and(gte(users.createdAt, start), sql`${users.createdAt} < ${end}`));

  /**
   * 活跃用户 = 当天发过楼层的去重作者。
   *
   * 不含「只登录不发帖」的人：目前没有可靠的登录事件表，
   * sessions.created_at 只在首次登录时写一次，用它算会把「挂着没动」
   * 的人算成活跃。宁可低估 —— 虚高的活跃数会让「社区还行」彻底失去依据。
   */
  const [activeRow] = await db
    .select({ count: sql<number>`count(distinct ${posts.authorId})::int` })
    .from(posts)
    .where(and(gte(posts.createdAt, start), sql`${posts.createdAt} < ${end}`, visiblePost()));

  /** 当天新主题里有多少得到过至少一条**他人**回复。作者自己连发不算「有人接」。 */
  const [repliedRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(threads)
    .where(
      and(
        gte(threads.createdAt, start),
        sql`${threads.createdAt} < ${end}`,
        sql`exists (select 1 from posts p where p.thread_id = ${threads.id} and p.floor > 1 and p.author_id <> ${threads.authorId} and p.state = 'visible')`,
      ),
    );

  const [solvedRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(threads)
    .where(
      and(
        gte(threads.createdAt, start),
        sql`${threads.createdAt} < ${end}`,
        isNotNull(threads.solvedPostId),
      ),
    );

  const [openedRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reports)
    .where(and(gte(reports.createdAt, start), sql`${reports.createdAt} < ${end}`));

  const [resolvedRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reports)
    .where(
      and(
        isNotNull(reports.handledAt),
        gte(reports.handledAt, start),
        sql`${reports.handledAt} < ${end}`,
      ),
    );

  /** 首回复时长中位数。用 percentile_cont 而不是自己排序取中间。 */
  const medianResult = await db.execute(sql`
    select percentile_cont(0.5) within group (order by minutes) as median
    from (
      select extract(epoch from (first_reply.at - t.created_at)) / 60 as minutes
      from threads t
      join lateral (
        select p.created_at as at
        from posts p
        where p.thread_id = t.id
          and p.floor > 1
          and p.author_id <> t.author_id
          and p.state = 'visible'
        order by p.floor asc
        limit 1
      ) first_reply on true
      where t.created_at >= ${start}
        and t.created_at < ${end}
    ) sub
  `);

  const medianRaw =
    (medianResult.rows?.[0] as { median?: string | null } | undefined)?.median ?? null;

  return {
    day,
    newThreads: threadRow?.count ?? 0,
    newPosts: postRow?.count ?? 0,
    newUsers: userRow?.count ?? 0,
    activeUsers: activeRow?.count ?? 0,
    repliedThreads: repliedRow?.count ?? 0,
    solvedThreads: solvedRow?.count ?? 0,
    reportsOpened: openedRow?.count ?? 0,
    reportsResolved: resolvedRow?.count ?? 0,
    medianFirstReplyMinutes: medianRaw === null ? null : Number(medianRaw),
  };
}

/**
 * 写入（幂等）。
 *
 * 用 onConflictDoUpdate 而不是 insert：「先删再插」会在删除与插入之间留下
 * 一个空窗口，那期间打开 /insights 的人会看到没有数据。
 */
export async function upsertDay(row: MetricsRow): Promise<void> {
  const payload = {
    newThreads: row.newThreads,
    newPosts: row.newPosts,
    newUsers: row.newUsers,
    activeUsers: row.activeUsers,
    repliedThreads: row.repliedThreads,
    solvedThreads: row.solvedThreads,
    reportsOpened: row.reportsOpened,
    reportsResolved: row.reportsResolved,
    medianFirstReplyMinutes:
      row.medianFirstReplyMinutes === null ? null : String(row.medianFirstReplyMinutes),
    computedAt: new Date(),
  };

  await db
    .insert(metricsDaily)
    .values({ day: row.day, ...payload })
    .onConflictDoUpdate({ target: metricsDaily.day, set: payload });
}

/** 读区间快照，按天升序。 */
export async function readRange(fromDay: string, toDay: string): Promise<MetricsRow[]> {
  const rows = await db
    .select()
    .from(metricsDaily)
    .where(and(gte(metricsDaily.day, fromDay), lte(metricsDaily.day, toDay)))
    .orderBy(metricsDaily.day);

  return rows.map((row) => ({
    day: row.day,
    newThreads: row.newThreads,
    newPosts: row.newPosts,
    newUsers: row.newUsers,
    activeUsers: row.activeUsers,
    repliedThreads: row.repliedThreads,
    solvedThreads: row.solvedThreads,
    reportsOpened: row.reportsOpened,
    reportsResolved: row.reportsResolved,
    medianFirstReplyMinutes:
      row.medianFirstReplyMinutes === null ? null : Number(row.medianFirstReplyMinutes),
  }));
}