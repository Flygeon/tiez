import { and, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { currencyAccounts, threadReads, trustRules, users } from "../../db/schema.ts";
import { getSettings } from "../settings/service.ts";

/** 信任等级按行为累积、不人工授予，规则存在 trust_rules，判定只有 evaluateTrustRules 一个入口。 */
export interface TrustStats {
  /** 可见楼层数（含首楼）。 */
  postCount: number;
  /** 主题数，归档与软删的不算。 */
  threadCount: number;
  /** 收到的赞数，自己赞自己不算。 */
  receivedLikes: number;
  /** 注册天数，向下取整。 */
  accountAgeDays: number;
  /** 去重后的已读主题数。 */
  readThreadCount: number;
  /** 累计阅读秒数（同一主题按最后一次停留计，不重复累加）。 */
  readSeconds: number;
}

export type TrustConditionType =
  | "post_count"
  | "thread_count"
  | "received_likes"
  | "account_age_days"
  | "read_thread_count"
  | "read_minutes"
  | "trust_level";

export const TRUST_CONDITION_TYPES: readonly TrustConditionType[] = [
  "post_count",
  "thread_count",
  "received_likes",
  "account_age_days",
  "read_thread_count",
  "read_minutes",
  "trust_level",
];

export const TRUST_CONDITION_LABELS: Readonly<Record<TrustConditionType, string>> = {
  post_count: "回帖数量",
  thread_count: "发帖数量",
  received_likes: "收到点赞",
  account_age_days: "注册天数",
  read_thread_count: "读帖数量",
  read_minutes: "读帖时长（分钟）",
  trust_level: "已达成的信任等级",
};

export interface TrustCondition {
  type: TrustConditionType;
  /** 门槛值；trust_level 类型是等级序号。 */
  value: number;
}

export interface TrustRuleGroup {
  /** 组内条件全部满足即视为达成。空组永远不成立。 */
  conditions: TrustCondition[];
}

export interface TrustLevelLimits {
  /** 两次发主题间隔（分钟），0 表示不限 */
  postIntervalMinutes: number;
  /** 每天最多发主题数，0 表示不限 */
  dailyThreadLimit: number;
  /** 正文最多外部链接数，0 表示不限 */
  maxExternalLinks: number;
  /** 每帖最多上传图片张数，0 表示不限 */
  maxImagesPerPost: number;
  /** 每天最多点赞次数，0 表示不限 */
  dailyLikeLimit: number;
  /** 私信权限：reply_only=只能回复，all=不限 */
  dmMode: "reply_only" | "all";
  /** 是否允许参与抽奖 */
  canJoinLottery: boolean;
  /** 是否允许发起抽奖 */
  canCreateLottery: boolean;
  /** 最高可设定的阅读门槛等级 */
  maxReadGateLevel: number;
}

export function parseLimits(raw: unknown, level = 0): TrustLevelLimits {
  const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const num = (k: string, fallback: number) =>
    typeof obj[k] === "number" && Number.isFinite(obj[k]) ? Math.max(0, Math.floor(obj[k] as number)) : fallback;
  return {
    postIntervalMinutes: num("postIntervalMinutes", level === 0 ? 10 : level === 1 ? 1 : 0),
    dailyThreadLimit: num("dailyThreadLimit", level === 0 ? 5 : level === 1 ? 20 : 0),
    maxExternalLinks: num("maxExternalLinks", level === 0 ? 2 : 0),
    maxImagesPerPost: num("maxImagesPerPost", level === 0 ? 3 : 0),
    dailyLikeLimit: num("dailyLikeLimit", level === 0 ? 20 : level === 1 ? 50 : level === 2 ? 100 : 150),
    dmMode: obj.dmMode === "reply_only" ? "reply_only" : level === 0 && obj.dmMode !== "all" ? "reply_only" : "all",
    canJoinLottery: typeof obj.canJoinLottery === "boolean" ? obj.canJoinLottery : level >= 1,
    canCreateLottery: typeof obj.canCreateLottery === "boolean" ? obj.canCreateLottery : level >= 1,
    maxReadGateLevel: num("maxReadGateLevel", level),
  };
}

export async function getTrustLevelLimits(level: number): Promise<TrustLevelLimits> {
  const [row] = await db
    .select({ limits: trustRules.limits })
    .from(trustRules)
    .where(eq(trustRules.level, level))
    .limit(1);
  return parseLimits(row?.limits, level);
}

export interface TrustRule {
  level: number;
  name: string;
  description: string;
  minPoints: number;
  limits: TrustLevelLimits;
  /** 一组都不成立时不算达成。 */
  groups: TrustRuleGroup[];
}

export type TrustLevel = number;

/** 纯函数：trust_level 条件查 reached 而非 stats，等级是累积事实不能现算。 */
function groupMet(group: TrustRuleGroup, stats: TrustStats, reached: ReadonlySet<number>): boolean {
  if (group.conditions.length === 0) return false;
  return group.conditions.every((condition) => {
    switch (condition.type) {
      case "post_count":
        return stats.postCount >= condition.value;
      case "thread_count":
        return stats.threadCount >= condition.value;
      case "received_likes":
        return stats.receivedLikes >= condition.value;
      case "account_age_days":
        return stats.accountAgeDays >= condition.value;
      case "read_thread_count":
        return stats.readThreadCount >= condition.value;
      case "read_minutes":
        return stats.readSeconds >= condition.value * 60;
      case "trust_level":
        return reached.has(condition.value);
      default:
        return false;
    }
  });
}

export interface TrustEvaluation {
  /** 按规则算出来的最高可达等级。 */
  level: number;
  /** 每个等级是否达成（供后台与个人页展示进度）。 */
  met: Map<number, boolean>;
  /** 解析过程中发现的循环依赖；非空说明这份规则需要管理员修。 */
  cycles: number[];
}

/** 纯函数：按等级从小到大求值，引用更高等级的视为不成立而不是报错。 */
export function evaluateTrustRules(
  rules: readonly TrustRule[],
  stats: TrustStats,
  baseLevel = 0,
): TrustEvaluation {
  const sorted = [...rules].sort((a, b) => a.level - b.level);
  const reached = new Set<number>();
  const met = new Map<number, boolean>();
  let level = baseLevel;

  // 已经到过的等级视为达成：等级只升不降，它是身份而不是积分。
  for (const rule of sorted) {
    if (rule.level <= baseLevel) reached.add(rule.level);
  }

  for (const rule of sorted) {
    if (rule.level <= baseLevel) {
      met.set(rule.level, true);
      continue;
    }
    const ok = rule.groups.some((group) => groupMet(group, stats, reached));
    met.set(rule.level, ok);
    if (ok) {
      reached.add(rule.level);
      if (rule.level > level) level = rule.level;
    }
  }

  return { level, met, cycles: findCycles(sorted) };
}

/** 找循环依赖，只把「已达成的等级」条件算作依赖边，配置写错要让人看见。 */
function findCycles(rules: readonly TrustRule[]): number[] {
  const edges = new Map<number, Set<number>>();
  for (const rule of rules) {
    const deps = new Set<number>();
    for (const group of rule.groups) {
      for (const condition of group.conditions) {
        if (condition.type === "trust_level") deps.add(condition.value);
      }
    }
    edges.set(rule.level, deps);
  }

  const cycles: number[] = [];
  for (const [level, deps] of edges) {
    const seen = new Set<number>();
    const stack = [...deps];
    while (stack.length > 0) {
      const next = stack.pop()!;
      if (next === level) {
        cycles.push(level);
        break;
      }
      if (seen.has(next)) continue;
      seen.add(next);
      for (const deeper of edges.get(next) ?? []) stack.push(deeper);
    }
  }
  return cycles;
}

/** 只在影响统计的动作后重算信任等级，不降级；到最高级时顺手把 member 升成 veteran。 */
export async function refreshTrustLevel(userId: string): Promise<TrustLevel | null> {
  const rows = await db
    .select({
      trustLevel: users.trustLevel,
      role: users.role,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  const rules = await loadTrustRules();
  const settings = await getSettings();
  const [acc] = await db
    .select({ totalEarned: currencyAccounts.totalEarned })
    .from(currencyAccounts)
    .where(
      and(
        eq(currencyAccounts.userId, userId),
        eq(currencyAccounts.currencyCode, settings.currencyDefaultCode),
      ),
    )
    .limit(1);
  const totalPoints = acc?.totalEarned ?? 0;

  let earnedLevel = row.trustLevel;
  for (const rule of rules) {
    if (totalPoints >= rule.minPoints && rule.level > earnedLevel) {
      earnedLevel = rule.level;
    }
  }
  const level = Math.max(row.trustLevel, earnedLevel);

  const topLevel = rules.reduce((max, rule) => Math.max(max, rule.level), 0);
  const promote = level >= topLevel && topLevel > 0 && row.role === "member";
  const improved = level > row.trustLevel;

  // 只升不降：统计会因取消赞、隐藏楼层变小，但等级是身份，不该被惩罚。
  if (!improved && !promote) return row.trustLevel;

  await db
    .update(users)
    .set({
      ...(improved ? { trustLevel: level } : {}),
      ...(promote ? { role: "veteran" } : {}),
    })
    .where(eq(users.id, userId));

  return improved ? level : row.trustLevel;
}

/** 阅读秒数由前端上报，按 MAX_READ_SECONDS_PER_THREAD 封顶，只取最长一次停留而不累加。 */
export const MAX_READ_SECONDS_PER_THREAD = 3600;

/** 少于这个秒数不计：扫一眼标题就返回不算读过。 */
export const MIN_READ_SECONDS = 5;

export async function recordThreadRead(
  userId: string,
  threadId: string,
  seconds: number,
  floor = 0,
): Promise<void> {
  if (!Number.isFinite(seconds)) return;
  const clamped = Math.min(Math.floor(seconds), MAX_READ_SECONDS_PER_THREAD);
  // 阅读进度不受停留门槛限制：扫一眼最新楼层也该清掉「有新回复」
  const lastFloor = Number.isFinite(floor) ? Math.max(0, Math.floor(floor)) : 0;
  if (clamped < MIN_READ_SECONDS && lastFloor === 0) return;
  const countedSeconds = clamped < MIN_READ_SECONDS ? 0 : clamped;

  await db
    .insert(threadReads)
    .values({
      userId,
      threadId,
      seconds: countedSeconds,
      lastFloor,
      firstReadAt: new Date(),
      lastReadAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [threadReads.userId, threadReads.threadId],
      set: {
        // 只保留最长的一次停留：读得久的那次才说明真的读过。
        seconds: sql`greatest(${threadReads.seconds}, ${countedSeconds})`,
        lastFloor: sql`greatest(${threadReads.lastFloor}, ${lastFloor})`,
        lastReadAt: new Date(),
      },
    });
}

/** 某个人当前的统计值，供个人页展示「还差多少」。 */
export async function loadTrustStats(userId: string): Promise<TrustStats | null> {
  const rows = await db
    .select({
      postCount: sql<number>`(select count(*)::int from posts where posts.author_id = ${userId} and posts.state = 'visible')`,
      threadCount: sql<number>`(select count(*)::int from threads where threads.author_id = ${userId} and threads.deleted_at is null and threads.status <> 'archived')`,
      receivedLikes: sql<number>`(select count(*)::int from reactions inner join posts p on p.id = reactions.post_id where p.author_id = ${userId} and reactions.user_id <> ${userId})`,
      accountAgeDays: sql<number>`floor(extract(epoch from (now() - users.created_at)) / 86400)::int`,
      readThreadCount: sql<number>`(select count(*)::int from thread_reads tr where tr.user_id = ${userId})`,
      readSeconds: sql<number>`(select coalesce(sum(tr.seconds), 0)::int from thread_reads tr where tr.user_id = ${userId})`,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  return {
    postCount: Number(row.postCount),
    threadCount: Number(row.threadCount),
    receivedLikes: Number(row.receivedLikes),
    accountAgeDays: Number(row.accountAgeDays),
    readThreadCount: Number(row.readThreadCount),
    readSeconds: Number(row.readSeconds),
  };
}

export interface TrustProgress {
  level: number;
  stats: TrustStats;
  /** 每个等级：是否达成，以及达成它还需要什么。 */
  rules: Array<{
    level: number;
    name: string;
    met: boolean;
    groups: Array<{ conditions: Array<{ type: TrustConditionType; label: string; required: number; current: number; met: boolean }> }>;
  }>;
  /** 最近的下一档；已经是最高档时为 null。 */
  next: { level: number; name: string } | null;
}

/** 条件当前的实际值。读帖时长按分钟给，因为门槛就是按分钟填的。 */
function currentOf(type: TrustConditionType, stats: TrustStats, level: number): number {
  switch (type) {
    case "post_count":
      return stats.postCount;
    case "thread_count":
      return stats.threadCount;
    case "received_likes":
      return stats.receivedLikes;
    case "account_age_days":
      return stats.accountAgeDays;
    case "read_thread_count":
      return stats.readThreadCount;
    case "read_minutes":
      return Math.floor(stats.readSeconds / 60);
    case "trust_level":
      // 「已达成几级」就是当前等级，不必再查一遍。
      return level;
    default:
      return 0;
  }
}

/** 只读地算某人距离下一档还差什么，读帖时长这类条件也要展示当前值。 */
export async function loadTrustProgress(userId: string): Promise<TrustProgress | null> {
  const rows = await db.select({ trustLevel: users.trustLevel }).from(users).where(eq(users.id, userId)).limit(1);
  const row = rows[0];
  if (!row) return null;

  const stats = await loadTrustStats(userId);
  if (!stats) return null;

  const rules = await loadTrustRules();
  const evaluation = evaluateTrustRules(rules, stats, row.trustLevel);
  const level = Math.max(row.trustLevel, evaluation.level);

  return {
    level,
    stats,
    rules: rules.map((rule) => ({
      level: rule.level,
      name: rule.name,
      met: level >= rule.level,
      groups: rule.groups.map((group) => ({
        conditions: group.conditions.map((condition) => {
          const current = currentOf(condition.type, stats, level);
          return {
            type: condition.type,
            label: TRUST_CONDITION_LABELS[condition.type],
            required: condition.value,
            current,
            met: current >= condition.value,
          };
        }),
      })),
    })),
    next: (() => {
      const next = rules.find((rule) => rule.level > level);
      return next ? { level: next.level, name: next.name } : null;
    })(),
  };
}

/** 全部等级规则，按等级升序。规则很少（个位数），每次读库比维护缓存更省心。 */
export async function loadTrustRules(): Promise<TrustRule[]> {
  const rows = await db.select().from(trustRules).orderBy(trustRules.level);
  return rows.map((row) => ({
    level: row.level,
    name: row.name,
    description: row.description,
    minPoints: row.minPoints,
    limits: parseLimits(row.limits, row.level),
    groups: parseGroups(row.groups),
  }));
}

/** 库里的 JSON 是管理员在后台拼出来的，读的时候容错到「忽略坏条目」而不是抛错。 */
export function parseGroups(raw: unknown): TrustRuleGroup[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((group): group is { conditions: unknown[] } =>
      typeof group === "object" && group !== null && Array.isArray((group as { conditions?: unknown }).conditions),
    )
    .map((group) => ({
      conditions: group.conditions
        .filter(
          (item): item is TrustCondition =>
            typeof item === "object" &&
            item !== null &&
            TRUST_CONDITION_TYPES.includes((item as { type?: TrustConditionType }).type as TrustConditionType) &&
            typeof (item as { value?: unknown }).value === "number" &&
            Number.isFinite((item as { value: number }).value),
        )
        .map((item) => ({ type: item.type, value: Math.round(item.value) })),
    }));
}
