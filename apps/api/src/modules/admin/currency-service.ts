import { eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { currencies, currencyAccounts, levelTiers } from "../../db/schema.ts";
import { conflict, notFound, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { writeAudit } from "../moderation/repo.ts";
import { assertAdminPrivilege } from "./privileges.ts";
import { invalidateSettingsCache } from "../settings/service.ts";
import { findCurrency, getTransactions, grant, spend, listAllCurrencies } from "../currency/service.ts";
import { listLevelTiers } from "../currency/repo.ts";

/**
 * 积分的后台操作。
 *
 * 权限统一用 admin:settings：积分规则就是站点配置的一部分，
 * 单开一个 admin:currency 只会让管理员在权限组里多勾一次同一件事。
 */

const CODE_RE = /^[a-z][a-z0-9_-]{1,19}$/;

const COLOR_VALUES = ["neutral", "primary", "info", "success", "warning"] as const;

export interface CurrencyAdminItem {
  code: string;
  name: string;
  symbol: string | null;
  isActive: boolean;
  initialBalance: number;
  position: number;
  /** 有多少人持有这种货币。删除前要知道影响面。 */
  holders: number;
}

export async function listCurrenciesAdmin(
  actor: SessionUser,
): Promise<{ currencies: CurrencyAdminItem[] }> {
  await assertAdminPrivilege(actor, "admin:settings");
  const rows = await listAllCurrencies();
  const counts = await db
    .select({
      code: currencyAccounts.currencyCode,
      holders: sql<number>`count(*)::int`,
    })
    .from(currencyAccounts)
    .groupBy(currencyAccounts.currencyCode);

  const holderMap = new Map(counts.map((row) => [row.code, row.holders]));
  return {
    currencies: rows.map((row) => ({ ...row, holders: holderMap.get(row.code) ?? 0 })),
  };
}

export interface CurrencyWriteInput {
  code: string;
  name: string;
  symbol?: string | null;
  initialBalance?: number;
  position?: number;
  isActive?: boolean;
}

export async function createCurrency(
  actor: SessionUser,
  input: CurrencyWriteInput,
  ip: string | null,
): Promise<CurrencyAdminItem> {
  await assertAdminPrivilege(actor, "admin:settings");

  const code = input.code.trim().toLowerCase();
  if (!CODE_RE.test(code)) {
    throw validationFailed("货币代号只能是小写字母开头的字母、数字、下划线与连字符，2–20 位", [
      { field: "code", message: "格式不对" },
    ]);
  }
  if (await findCurrency(code)) throw conflict("这个货币代号已经存在");
  // 代号一旦被流水引用就不能改，所以建的时候就把名字留好；改名不影响账。

  const [created] = await db
    .insert(currencies)
    .values({
      code,
      name: input.name.trim(),
      symbol: input.symbol?.trim() || null,
      initialBalance: input.initialBalance ?? 0,
      position: input.position ?? 0,
    })
    .returning();

  // 设置缓存里存着「默认货币」的解析结果，货币一变就得让它重新算。
  invalidateSettingsCache();
  await writeAudit({
    actorId: actor.id,
    action: "currency.create",
    targetType: "currency",
    targetId: code,
    before: null,
    after: { code, name: created.name },
    ip,
  });

  return { ...created, isActive: created.isActive, holders: 0 };
}

export async function updateCurrency(
  actor: SessionUser,
  code: string,
  input: Partial<Omit<CurrencyWriteInput, "code">>,
  ip: string | null,
): Promise<CurrencyAdminItem> {
  await assertAdminPrivilege(actor, "admin:settings");

  const before = await findCurrency(code);
  if (!before) throw notFound("货币不存在");

  const [updated] = await db
    .update(currencies)
    .set({
      name: input.name?.trim() ?? before.name,
      symbol: input.symbol === undefined ? before.symbol : input.symbol?.trim() || null,
      initialBalance: input.initialBalance ?? before.initialBalance,
      position: input.position ?? before.position,
      isActive: input.isActive ?? true,
      updatedAt: new Date(),
    })
    .where(eq(currencies.code, code))
    .returning();

  invalidateSettingsCache();
  await writeAudit({
    actorId: actor.id,
    action: "currency.update",
    targetType: "currency",
    targetId: code,
    before: { name: before.name, symbol: before.symbol },
    after: { name: updated.name, symbol: updated.symbol, isActive: updated.isActive },
    ip,
  });

  return { ...updated, holders: 0 };
}

/**
 * 删除货币。
 *
 * 有余额就不让删：那是真实存在的账，删掉等于替用户把钱清零。
 * 想停用请把 isActive 关掉 —— 那才是正确的「下架」动作。
 */
export async function deleteCurrency(actor: SessionUser, code: string, ip: string | null): Promise<{ deleted: true }> {
  await assertAdminPrivilege(actor, "admin:settings");
  const before = await findCurrency(code);
  if (!before) throw notFound("货币不存在");

  const [used] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(currencyAccounts)
    .where(eq(currencyAccounts.currencyCode, code));

  if ((used?.count ?? 0) > 0) {
    throw conflict("已经有人在用这种货币了，不能删除。请改为停用");
  }

  await db.delete(currencies).where(eq(currencies.code, code));
  invalidateSettingsCache();
  await writeAudit({
    actorId: actor.id,
    action: "currency.delete",
    targetType: "currency",
    targetId: code,
    before: { name: before.name },
    after: null,
    ip,
  });
  return { deleted: true };
}

export interface ManualAdjustInput {
  userId: string;
  currencyCode: string;
  amount: number;
  reason?: string;
}

/**
 * 手动增减。正数入账，负数扣款。
 *
 * 与自动加分的区别：不受每日上限约束、不去重、扣款允许扣成负数吗 —— 不允许。
 * 管理员想清零请分两步：先看余额，再扣对应的数；允许负数会让「余额」这个
 * 数字失去意义，之后每一处展示都要处理负号。
 */
export async function adjustBalance(
  actor: SessionUser,
  input: ManualAdjustInput,
  ip: string | null,
): Promise<{ balance: number }> {
  await assertAdminPrivilege(actor, "admin:settings");

  const currency = await findCurrency(input.currencyCode);
  if (!currency) throw notFound("货币不存在");
  if (input.amount === 0) throw validationFailed("调整金额不能为 0");

  const description = input.reason?.trim() || (input.amount > 0 ? "管理员发放" : "管理员扣除");

  if (input.amount > 0) {
    const balance = await grant({
      userId: input.userId,
      currencyCode: currency.code,
      amount: input.amount,
      type: "admin_grant",
      referenceType: "admin",
      referenceId: actor.id,
      description,
    });
    await writeAudit({
      actorId: actor.id,
      action: "currency.grant",
      targetType: "user",
      targetId: input.userId,
      before: null,
      after: { currencyCode: currency.code, amount: input.amount, balance },
      ip,
    });
    return { balance };
  }

  const balance = await spend({
    userId: input.userId,
    currencyCode: currency.code,
    amount: -input.amount,
    type: "admin_deduct",
    referenceType: "admin",
    referenceId: actor.id,
    description,
  });

  if (balance < 0) throw validationFailed("余额不足，扣不成负数");
  await writeAudit({
    actorId: actor.id,
    action: "currency.deduct",
    targetType: "user",
    targetId: input.userId,
    before: null,
    after: { currencyCode: currency.code, amount: input.amount, balance },
    ip,
  });
  return { balance };
}

export async function listTransactionsAdmin(
  actor: SessionUser,
  params: { currencyCode?: string; type?: string; limit: number; offset: number },
) {
  await assertAdminPrivilege(actor, "admin:settings");
  return getTransactions(params);
}

export interface TierInput {
  level: number;
  name: string;
  minEarned: number;
  color?: string;
}

export async function listTiersAdmin(actor: SessionUser) {
  await assertAdminPrivilege(actor, "admin:settings");
  return { tiers: await listLevelTiers() };
}

export async function createTier(actor: SessionUser, input: TierInput, ip: string | null) {
  await assertAdminPrivilege(actor, "admin:settings");

  const existing = await listLevelTiers();
  if (existing.some((tier) => tier.level === input.level)) {
    throw conflict("这个等级序号已经存在");
  }
  if (input.level < 1 || input.level > 100) throw validationFailed("等级序号只能是 1–100");

  const [created] = await db
    .insert(levelTiers)
    .values({
      level: input.level,
      name: input.name.trim(),
      minEarned: input.minEarned,
      color: normalizeColor(input.color),
    })
    .returning();

  await writeAudit({
    actorId: actor.id,
    action: "level.create",
    targetType: "level",
    targetId: created.id,
    before: null,
    after: { level: created.level, name: created.name, minEarned: created.minEarned },
    ip,
  });
  return created;
}

export async function updateTier(
  actor: SessionUser,
  id: string,
  input: Partial<TierInput>,
  ip: string | null,
) {
  await assertAdminPrivilege(actor, "admin:settings");

  const existing = await listLevelTiers();
  const before = existing.find((tier) => tier.id === id);
  if (!before) throw notFound("等级不存在");

  if (input.level !== undefined && input.level !== before.level) {
    if (existing.some((tier) => tier.level === input.level)) throw conflict("这个等级序号已经存在");
  }

  const [updated] = await db
    .update(levelTiers)
    .set({
      level: input.level ?? before.level,
      name: input.name?.trim() ?? before.name,
      minEarned: input.minEarned ?? before.minEarned,
      color: input.color === undefined ? before.color : normalizeColor(input.color),
      updatedAt: new Date(),
    })
    .where(eq(levelTiers.id, id))
    .returning();

  await writeAudit({
    actorId: actor.id,
    action: "level.update",
    targetType: "level",
    targetId: id,
    before,
    after: { level: updated.level, name: updated.name, minEarned: updated.minEarned },
    ip,
  });
  return updated;
}

export async function deleteTier(actor: SessionUser, id: string, ip: string | null) {
  await assertAdminPrivilege(actor, "admin:settings");
  const existing = await listLevelTiers();
  if (existing.length <= 1) throw validationFailed("至少要保留一个等级");
  const before = existing.find((tier) => tier.id === id);
  if (!before) throw notFound("等级不存在");

  await db.delete(levelTiers).where(eq(levelTiers.id, id));
  await writeAudit({
    actorId: actor.id,
    action: "level.delete",
    targetType: "level",
    targetId: id,
    before,
    after: null,
    ip,
  });
  return { deleted: true };
}

function normalizeColor(color: string | undefined): string {
  if (!color) return "neutral";
  return (COLOR_VALUES as readonly string[]).includes(color) ? color : "neutral";
}
