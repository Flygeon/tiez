import { and, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import {
  checkIns,
  currencyAccounts,
  currencyTransactions,
  postRewards,
  posts,
  users,
} from "../../db/schema.ts";
import { conflict, forbidden, notFound, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { insertNotifications } from "../notify/repo.ts";
import { publishToUsers } from "../../lib/sse.ts";
import { getSettings } from "../settings/service.ts";
import {
  findAccount,
  findAccounts,
  findActiveCurrency,
  findCheckIn,
  findCurrency,
  listActiveCurrencies,
  listAllCurrencies,
  listLevelTiers,
  listRewardsForPost,
  listTransactions,
  sumEarnedSince,
  hasTransactionLike,
} from "./repo.ts";

/** 积分账本核心规则：余额与流水只能经此修改，更新余额与写流水必须同一事务 */

/** 自动加分的三种类型。每日上限只统计这三种，管理员手动发放不受限。 */
const EARN_TYPES = ["thread_reward", "reply_reward", "like_reward"] as const;

/** 解析默认货币。配置里填的代号不存在或已停用时，回落到第一种启用货币。 */
export async function resolveDefaultCurrency(): Promise<{ code: string; name: string; symbol: string | null }> {
  const settings = await getSettings();
  const configured = await findActiveCurrency(settings.currencyDefaultCode);
  if (configured) return configured;
  const [first] = await listActiveCurrencies();
  if (!first) throw validationFailed("还没有启用的货币，请先在后台添加一种");
  return first;
}

export interface LedgerEntry {
  userId: string;
  currencyCode: string;
  amount: number;
  type: string;
  referenceType?: string;
  referenceId?: string;
  relatedUserId?: string;
  description?: string;
  /** 允许余额变成负数。默认不允许：不允许时扣款是原子的条件更新。 */
  allowNegative?: boolean;
}

/** 入账（系统 → 用户）：账户不存在先建，并发首笔撞唯一索引后回退成读 */
export async function grant(entry: LedgerEntry): Promise<number> {
  if (entry.amount <= 0) throw validationFailed("入账金额必须是正数");

  return db.transaction(async (tx) => {
    const account = await ensureAccount(tx, entry.userId, entry.currencyCode);
    const newBalance = account.balance + entry.amount;

    await tx
      .update(currencyAccounts)
      .set({
        balance: newBalance,
        totalEarned: account.totalEarned + entry.amount,
        updatedAt: new Date(),
      })
      .where(eq(currencyAccounts.id, account.id));

    await tx.insert(currencyTransactions).values({
      userId: entry.userId,
      currencyCode: entry.currencyCode,
      amount: entry.amount,
      balanceAfter: newBalance,
      type: entry.type,
      referenceType: entry.referenceType ?? null,
      referenceId: entry.referenceId ?? null,
      relatedUserId: entry.relatedUserId ?? null,
      description: entry.description ?? null,
    });

    return newBalance;
  });
}

/** 扣款（用户 → 系统）：不允许负数时用带条件的 UPDATE，余额不足返回 -1 */
export async function spend(entry: LedgerEntry): Promise<number> {
  if (entry.amount <= 0) throw validationFailed("扣款金额必须是正数");

  return db.transaction(async (tx) => {
    const account = await ensureAccount(tx, entry.userId, entry.currencyCode);
    const allowNegative = entry.allowNegative === true;

    const rows = await tx
      .update(currencyAccounts)
      .set({
        balance: sql`${currencyAccounts.balance} - ${entry.amount}`,
        totalSpent: sql`${currencyAccounts.totalSpent} + ${entry.amount}`,
        updatedAt: new Date(),
      })
      .where(
        allowNegative
          ? eq(currencyAccounts.id, account.id)
          : and(
              eq(currencyAccounts.id, account.id),
              sql`${currencyAccounts.balance} >= ${entry.amount}`,
            ),
      )
      .returning({ balance: currencyAccounts.balance });

    const row = rows[0];
    if (!row) return -1;

    await tx.insert(currencyTransactions).values({
      userId: entry.userId,
      currencyCode: entry.currencyCode,
      amount: -entry.amount,
      balanceAfter: row.balance,
      type: entry.type,
      referenceType: entry.referenceType ?? null,
      referenceId: entry.referenceId ?? null,
      relatedUserId: entry.relatedUserId ?? null,
      description: entry.description ?? null,
    });

    return row.balance;
  });
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function ensureAccount(tx: Tx, userId: string, currencyCode: string) {
  const rows = await tx
    .select()
    .from(currencyAccounts)
    .where(
      and(eq(currencyAccounts.userId, userId), eq(currencyAccounts.currencyCode, currencyCode)),
    )
    .limit(1);

  const existing = rows[0];
  if (existing) return existing;

  const inserted = await tx
    .insert(currencyAccounts)
    .values({ userId, currencyCode })
    .onConflictDoNothing()
    .returning();

  if (inserted[0]) return inserted[0];

  const [again] = await tx
    .select()
    .from(currencyAccounts)
    .where(
      and(eq(currencyAccounts.userId, userId), eq(currencyAccounts.currencyCode, currencyCode)),
    )
    .limit(1);
  return again;
}

export interface WalletView {
  currencyEnabled: boolean;
  currencies: Array<{ code: string; name: string; symbol: string | null }>;
  /** 每种启用货币各自的余额。没有账户的货币补 0，前端不用判空。 */
  balances: Array<{
    currencyCode: string;
    name: string;
    symbol: string | null;
    balance: number;
    totalEarned: number;
    totalSpent: number;
  }>;
  checkIn: {
    enabled: boolean;
    todayDone: boolean;
    streak: number;
    totalDays: number;
    /** 今天签到能拿多少（含连续加成），已签到时是本次实际入账额。 */
    nextAmount: number;
    base: number;
    streakBonus: number;
  };
}

/** 「今天」的日期字符串，按后台配置的时区偏移算。 */
export function siteDay(offsetHours: number, now = new Date()): string {
  const shifted = new Date(now.getTime() + offsetHours * 3600_000);
  return shifted.toISOString().slice(0, 10);
}

/** 今天零点对应的 UTC 时刻，给「今天的累计入账」这类查询当起点。 */
export function siteDayStart(offsetHours: number, now = new Date()): Date {
  const shifted = new Date(now.getTime() + offsetHours * 3600_000);
  const day = shifted.toISOString().slice(0, 10);
  return new Date(Date.parse(day + "T00:00:00Z") - offsetHours * 3600_000);
}

export function checkInAmount(streak: number, base: number, streakBonus: number): number {
  // 连续加成封顶 6 天：不封顶的话老用户每天白拿几百，通胀到没人再在意积分。
  const bonusDays = Math.min(Math.max(streak - 1, 0), 6);
  return base + bonusDays * streakBonus;
}

export async function getWallet(user: SessionUser): Promise<WalletView> {
  const settings = await getSettings();
  const enabled = settings.currencyEnabled;
  const currencies = enabled ? await listActiveCurrencies() : [];
  const accounts = enabled ? await findAccounts(user.id) : [];
  const checkInRow = enabled ? await findCheckIn(user.id) : null;

  const byCode = new Map(accounts.map((account) => [account.currencyCode, account]));
  const today = siteDay(settings.timezoneOffset);
  const todayDone = checkInRow?.lastDay === today;
  // 今天没签到时，接下来一次签到的连续天数 = 昨天签过 ? 上次连续 + 1 : 1。
  const tomorrowStreak = todayDone
    ? checkInRow!.streak
    : checkInRow?.lastDay === siteDay(settings.timezoneOffset, new Date(Date.now() - 86400_000))
      ? checkInRow.streak + 1
      : 1;

  return {
    currencyEnabled: enabled,
    currencies: currencies.map(({ code, name, symbol }) => ({ code, name, symbol })),
    balances: currencies.map((currency) => {
      const account = byCode.get(currency.code);
      return {
        currencyCode: currency.code,
        name: currency.name,
        symbol: currency.symbol,
        balance: account?.balance ?? 0,
        totalEarned: account?.totalEarned ?? 0,
        totalSpent: account?.totalSpent ?? 0,
      };
    }),
    checkIn: {
      enabled: enabled && settings.checkInEnabled,
      todayDone,
      streak: checkInRow?.streak ?? 0,
      totalDays: checkInRow?.totalDays ?? 0,
      nextAmount: checkInAmount(tomorrowStreak, settings.checkInBase, settings.checkInStreakBonus),
      base: settings.checkInBase,
      streakBonus: settings.checkInStreakBonus,
    },
  };
}

export interface CheckInResult {
  amount: number;
  streak: number;
  balance: number;
  currencyCode: string;
}

/** 每日签到：幂等靠数据库条件更新而非缓存，并发重复签到只有一次能改到行 */
export async function checkIn(user: SessionUser): Promise<CheckInResult> {
  const settings = await getSettings();
  if (!settings.currencyEnabled) throw forbidden("本站没有启用积分系统");
  if (!settings.checkInEnabled) throw forbidden("本站没有开启签到");
  if (user.status !== "active") throw forbidden("账号状态异常");

  const currency = await resolveDefaultCurrency();
  const today = siteDay(settings.timezoneOffset);
  const yesterday = siteDay(settings.timezoneOffset, new Date(Date.now() - 86400_000));

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(checkIns)
      .where(eq(checkIns.userId, user.id))
      .for("update")
      .limit(1);

    if (row && row.lastDay === today) throw conflict("今天已经签到过了");

    const streak = row && row.lastDay === yesterday ? row.streak + 1 : 1;
    const amount = checkInAmount(streak, settings.checkInBase, settings.checkInStreakBonus);

    if (row) {
      await tx
        .update(checkIns)
        .set({ lastDay: today, streak, totalDays: row.totalDays + 1, updatedAt: new Date() })
        .where(eq(checkIns.userId, user.id));
    } else {
      await tx.insert(checkIns).values({ userId: user.id, lastDay: today, streak, totalDays: 1 });
    }

    const account = await ensureAccount(tx, user.id, currency.code);
    const balance = account.balance + amount;
    await tx
      .update(currencyAccounts)
      .set({
        balance,
        totalEarned: account.totalEarned + amount,
        updatedAt: new Date(),
      })
      .where(eq(currencyAccounts.id, account.id));

    await tx.insert(currencyTransactions).values({
      userId: user.id,
      currencyCode: currency.code,
      amount,
      balanceAfter: balance,
      type: "check_in",
      referenceType: "check_in",
      referenceId: today,
      description: `每日签到（连续 ${streak} 天）`,
    });

    return { amount, streak, balance, currencyCode: currency.code };
  });
}

/** 发主题 / 回复 / 获赞加分：须开关开启、未重复入账、未超每日上限，否则静默返回 null */
export async function award(params: {
  userId: string;
  amount: number;
  type: (typeof EARN_TYPES)[number];
  referenceType: string;
  referenceId: string;
  description: string;
}): Promise<number | null> {
  if (params.amount <= 0) return null;

  const settings = await getSettings();
  if (!settings.currencyEnabled) return null;

  if (settings.earnDailyCap > 0) {
    const since = siteDayStart(settings.timezoneOffset);
    const earned = await sumEarnedSince(
      params.userId,
      settings.currencyDefaultCode,
      since,
      [...EARN_TYPES],
    );
    if (earned + params.amount > settings.earnDailyCap) return null;
  }

  const currency = await resolveDefaultCurrency();
  const duplicated = await hasTransactionLike(
    params.type,
    params.referenceType,
    params.referenceId,
  );
  if (duplicated) return null;

  return grant({
    userId: params.userId,
    currencyCode: currency.code,
    amount: params.amount,
    type: params.type,
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    description: params.description,
  });
}

export interface RewardResult {
  amount: number;
  currencyCode: string;
  balance: number;
  toHandle: string;
}

/** 帖子打赏：扣打赏人、加作者各留一条流水，不允许打赏自己的楼层 */
export async function rewardPost(
  user: SessionUser,
  postId: string,
  amount: number,
  message: string | null,
): Promise<RewardResult> {
  const settings = await getSettings();
  if (!settings.currencyEnabled) throw forbidden("本站没有启用积分系统");
  if (!settings.rewardEnabled) throw forbidden("本站没有开启打赏");
  if (user.status !== "active") throw forbidden("账号状态异常");
  if (amount < settings.rewardMin) throw validationFailed(`打赏不能少于 ${settings.rewardMin}`);
  if (amount > settings.rewardMax) throw validationFailed(`打赏不能超过 ${settings.rewardMax}`);

  const [post] = await db
    .select({
      id: posts.id,
      authorId: posts.authorId,
      threadId: posts.threadId,
      state: posts.state,
      floor: posts.floor,
    })
    .from(posts)
    .where(eq(posts.id, postId))
    .limit(1);

  if (!post || post.state !== "visible") throw notFound("楼层不存在");
  if (post.authorId === user.id) throw validationFailed("不能打赏自己的楼层");

  const [author] = await db
    .select({ handle: users.handle, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, post.authorId))
    .limit(1);
  if (!author) throw notFound("作者不存在");

  const currency = await resolveDefaultCurrency();
  const reference = `reward_${postId}_${Date.now()}`;

  const balance = await spend({
    userId: user.id,
    currencyCode: currency.code,
    amount,
    type: "reward_out",
    referenceType: "post",
    referenceId: reference,
    relatedUserId: post.authorId,
    description: `打赏 ${author.displayName} 的 ${post.floor} 楼`,
  });

  if (balance < 0) throw validationFailed("余额不足");

  await grant({
    userId: post.authorId,
    currencyCode: currency.code,
    amount,
    type: "reward_in",
    referenceType: "post",
    referenceId: reference,
    relatedUserId: user.id,
    description: `收到 ${user.displayName} 的打赏`,
  });

  await db.insert(postRewards).values({
    postId,
    fromUserId: user.id,
    toUserId: post.authorId,
    amount,
    currencyCode: currency.code,
    message,
  });

  try {
    await insertNotifications([
      {
        userId: post.authorId,
        actorId: user.id,
        kind: "reward",
        threadId: post.threadId,
        postId,
      },
    ]);
    // 事件名是固定集合，打赏复用 notification 以让前端自动失效通知角标与钱包查询
    publishToUsers([post.authorId], "notification", {
      unread: -1,
      reward: {
        threadId: post.threadId,
        postId,
        amount,
        currencyCode: currency.code,
        fromHandle: user.handle,
      },
    });
  } catch {
    // 通知失败不影响打赏本身：钱已经到账了，收件箱下次刷新会补上。
  }

  return { amount, currencyCode: currency.code, balance, toHandle: author.handle };
}

export async function getPostRewards(postId: string): Promise<
  Array<{
    id: string;
    amount: number;
    currencyCode: string;
    message: string | null;
    fromHandle: string;
    createdAt: string;
  }>
> {
  const rows = await listRewardsForPost(postId);
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

export interface LevelInfo {
  level: number;
  name: string;
  color: string;
  minEarned: number;
  nextMinEarned: number | null;
  /** 距离下一档还差多少；已经满级时为 0。 */
  remaining: number;
  tiers: Array<{ level: number; name: string; minEarned: number; color: string }>;
}

/** 积分等级按累计获得纯函数计算、不写库，避免多处同步等级列 */
export async function getLevel(userId: string): Promise<LevelInfo | null> {
  const settings = await getSettings();
  if (!settings.currencyEnabled) return null;

  const [tiers, account] = await Promise.all([
    listLevelTiers(),
    findAccount(userId, settings.currencyDefaultCode),
  ]);
  if (tiers.length === 0) return null;

  const earned = account?.totalEarned ?? 0;
  const reached = tiers.filter((tier) => tier.minEarned <= earned);
  const current = reached[reached.length - 1] ?? tiers[0];
  const next = tiers.find((tier) => tier.minEarned > earned) ?? null;

  return {
    level: current.level,
    name: current.name,
    color: current.color,
    minEarned: current.minEarned,
    nextMinEarned: next ? next.minEarned : null,
    remaining: next ? next.minEarned - earned : 0,
    tiers: tiers.map(({ level, name, minEarned, color }) => ({ level, name, minEarned, color })),
  };
}

export async function getTransactions(params: {
  userId?: string;
  currencyCode?: string;
  type?: string;
  limit: number;
  offset: number;
}): Promise<{
  transactions: Array<{
    id: string;
    handle: string;
    displayName: string;
    currencyCode: string;
    amount: number;
    balanceAfter: number;
    type: string;
    description: string | null;
    createdAt: string;
  }>;
  total: number;
}> {
  const { rows, total } = await listTransactions(params);
  return {
    transactions: rows.map((row) => ({
      id: row.id,
      handle: row.handle,
      displayName: row.displayName,
      currencyCode: row.currencyCode,
      amount: row.amount,
      balanceAfter: row.balanceAfter,
      type: row.type,
      description: row.description,
      createdAt: row.createdAt.toISOString(),
    })),
    total,
  };
}

export { findCurrency, listActiveCurrencies, listAllCurrencies };
