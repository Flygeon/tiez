import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import {
  checkIns,
  currencies,
  currencyAccounts,
  currencyTransactions,
  levelTiers,
  postRewards,
  users,
} from "../../db/schema.ts";

export interface CurrencySummary {
  code: string;
  name: string;
  symbol: string | null;
  initialBalance: number;
  position: number;
}

/** 只取启用中的货币。前端下拉、默认货币解析都走它。 */
export async function listActiveCurrencies(): Promise<CurrencySummary[]> {
  return db
    .select({
      code: currencies.code,
      name: currencies.name,
      symbol: currencies.symbol,
      initialBalance: currencies.initialBalance,
      position: currencies.position,
    })
    .from(currencies)
    .where(eq(currencies.isActive, true))
    .orderBy(currencies.position, currencies.code);
}

export async function listAllCurrencies(): Promise<
  Array<CurrencySummary & { isActive: boolean; createdAt: Date }>
> {
  return db
    .select({
      code: currencies.code,
      name: currencies.name,
      symbol: currencies.symbol,
      initialBalance: currencies.initialBalance,
      position: currencies.position,
      isActive: currencies.isActive,
      createdAt: currencies.createdAt,
    })
    .from(currencies)
    .orderBy(currencies.position, currencies.code);
}

export async function findCurrency(code: string): Promise<CurrencySummary | null> {
  const rows = await db
    .select({
      code: currencies.code,
      name: currencies.name,
      symbol: currencies.symbol,
      initialBalance: currencies.initialBalance,
      position: currencies.position,
    })
    .from(currencies)
    .where(eq(currencies.code, code))
    .limit(1);
  return rows[0] ?? null;
}

export async function findActiveCurrency(code: string): Promise<CurrencySummary | null> {
  const rows = await db
    .select({
      code: currencies.code,
      name: currencies.name,
      symbol: currencies.symbol,
      initialBalance: currencies.initialBalance,
      position: currencies.position,
    })
    .from(currencies)
    .where(and(eq(currencies.code, code), eq(currencies.isActive, true)))
    .limit(1);
  return rows[0] ?? null;
}

export interface AccountBalance {
  currencyCode: string;
  balance: number;
  totalEarned: number;
  totalSpent: number;
}

export async function findAccounts(userId: string): Promise<AccountBalance[]> {
  return db
    .select({
      currencyCode: currencyAccounts.currencyCode,
      balance: currencyAccounts.balance,
      totalEarned: currencyAccounts.totalEarned,
      totalSpent: currencyAccounts.totalSpent,
    })
    .from(currencyAccounts)
    .innerJoin(currencies, eq(currencies.code, currencyAccounts.currencyCode))
    .where(eq(currencyAccounts.userId, userId))
    .orderBy(currencies.position, currencies.code);
}

export async function findAccount(
  userId: string,
  currencyCode: string,
): Promise<AccountBalance | null> {
  const rows = await db
    .select({
      currencyCode: currencyAccounts.currencyCode,
      balance: currencyAccounts.balance,
      totalEarned: currencyAccounts.totalEarned,
      totalSpent: currencyAccounts.totalSpent,
    })
    .from(currencyAccounts)
    .where(
      and(eq(currencyAccounts.userId, userId), eq(currencyAccounts.currencyCode, currencyCode)),
    )
    .limit(1);
  return rows[0] ?? null;
}

export interface TransactionRow {
  id: string;
  userId: string;
  handle: string;
  displayName: string;
  currencyCode: string;
  amount: number;
  balanceAfter: number;
  type: string;
  referenceType: string | null;
  referenceId: string | null;
  relatedHandle: string | null;
  description: string | null;
  createdAt: Date;
}

export async function listTransactions(params: {
  userId?: string;
  currencyCode?: string;
  type?: string;
  limit: number;
  offset: number;
}): Promise<{ rows: TransactionRow[]; total: number }> {
  const filters = [
    params.userId ? eq(currencyTransactions.userId, params.userId) : undefined,
    params.currencyCode ? eq(currencyTransactions.currencyCode, params.currencyCode) : undefined,
    params.type ? eq(currencyTransactions.type, params.type) : undefined,
  ].filter((value): value is NonNullable<typeof value> => value !== undefined);

  const where = filters.length > 0 ? and(...filters) : undefined;

  const rows = await db
    .select({
      id: currencyTransactions.id,
      userId: currencyTransactions.userId,
      handle: users.handle,
      displayName: users.displayName,
      currencyCode: currencyTransactions.currencyCode,
      amount: currencyTransactions.amount,
      balanceAfter: currencyTransactions.balanceAfter,
      type: currencyTransactions.type,
      referenceType: currencyTransactions.referenceType,
      referenceId: currencyTransactions.referenceId,
      description: currencyTransactions.description,
      createdAt: currencyTransactions.createdAt,
    })
    .from(currencyTransactions)
    .innerJoin(users, eq(users.id, currencyTransactions.userId))
    .where(where)
    .orderBy(desc(currencyTransactions.createdAt))
    .limit(params.limit)
    .offset(params.offset);

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(currencyTransactions)
    .where(where);

  return {
    rows: rows.map((row) => ({ ...row, relatedHandle: null })),
    total: countRow?.count ?? 0,
  };
}

/** 按 referenceId 前缀判断获赞是否入账，去重键形如 post:<id>:<点赞人> */
export async function hasTransactionLike(
  type: string,
  referenceType: string,
  referencePrefix: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: currencyTransactions.id })
    .from(currencyTransactions)
    .where(
      and(
        eq(currencyTransactions.type, type),
        eq(currencyTransactions.referenceType, referenceType),
        sql`${currencyTransactions.referenceId} like ${referencePrefix + "%"}`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** 当日入账用 SUM 求和而非维护计数器：计数器与流水一旦对不上就修不回来 */
export async function sumEarnedSince(
  userId: string,
  currencyCode: string,
  since: Date,
  types: string[],
): Promise<number> {
  if (types.length === 0) return 0;
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${currencyTransactions.amount}), 0)::int`,
    })
    .from(currencyTransactions)
    .where(
      and(
        eq(currencyTransactions.userId, userId),
        eq(currencyTransactions.currencyCode, currencyCode),
        sql`${currencyTransactions.createdAt} >= ${since}`,
        sql`${currencyTransactions.type} in (${sql.join(
          types.map((type) => sql`${type}`),
          sql`, `,
        )})`,
      ),
    );
  return row?.total ?? 0;
}

export async function findCheckIn(userId: string): Promise<{
  lastDay: string;
  streak: number;
  totalDays: number;
} | null> {
  const rows = await db
    .select({ lastDay: checkIns.lastDay, streak: checkIns.streak, totalDays: checkIns.totalDays })
    .from(checkIns)
    .where(eq(checkIns.userId, userId))
    .limit(1);
  return rows[0] ?? null;
}

export async function listLevelTiers(): Promise<
  Array<{ id: string; level: number; name: string; minEarned: number; color: string }>
> {
  return db
    .select({
      id: levelTiers.id,
      level: levelTiers.level,
      name: levelTiers.name,
      minEarned: levelTiers.minEarned,
      color: levelTiers.color,
    })
    .from(levelTiers)
    .orderBy(levelTiers.level);
}

/** 按楼层 id 集合一次查完打赏记录，避免逐层查询的 N 次往返 */
export async function listRewardsForPosts(postIds: string[]): Promise<
  Array<{
    postId: string;
    id: string;
    amount: number;
    currencyCode: string;
    message: string | null;
    fromHandle: string;
    createdAt: Date;
  }>
> {
  if (postIds.length === 0) return [];
  return db
    .select({
      postId: postRewards.postId,
      id: postRewards.id,
      amount: postRewards.amount,
      currencyCode: postRewards.currencyCode,
      message: postRewards.message,
      createdAt: postRewards.createdAt,
      fromHandle: users.handle,
    })
    .from(postRewards)
    .innerJoin(users, eq(users.id, postRewards.fromUserId))
    .where(inArray(postRewards.postId, postIds))
    .orderBy(desc(postRewards.createdAt));
}

export async function listRewardsForPost(postId: string): Promise<
  Array<{
    id: string;
    amount: number;
    currencyCode: string;
    message: string | null;
    fromHandle: string;
    createdAt: Date;
  }>
> {
  return db
    .select({
      id: postRewards.id,
      amount: postRewards.amount,
      currencyCode: postRewards.currencyCode,
      message: postRewards.message,
      createdAt: postRewards.createdAt,
      fromHandle: users.handle,
    })
    .from(postRewards)
    .innerJoin(users, eq(users.id, postRewards.fromUserId))
    .where(eq(postRewards.postId, postId))
    .orderBy(desc(postRewards.createdAt))
    .limit(10);
}
