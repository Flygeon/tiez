import { eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { threadReads, trustRules, users } from "../../db/schema.ts";
import { listTitles, pickTitle } from "./titles.ts";

/**
 * 信任等级：按行为累积，不人工授予。
 *
 * 等级决定「能做什么」，角色决定「能管谁」。规则不再写死在代码里 ——
 * 门槛是后台可改的数据（trust_rules），这里是执行规则的引擎：
 *
 *   每个等级 = 若干「条件组」；
 *   组内条件全部满足 → 这构成立；
 *   任一组成立 → 这个等级达成。
 *
 * 之所以是「组」而不是一层扁平的 AND/OR：真实站点常见的是
 * 「要么老实写帖子，要么安静地读并偶尔回」这类并列路线，两组各管一条，
 * 比一条超长的布尔表达式好读，也好在后台按行编辑。
 *
 * 判定是纯函数（evaluateTrustRules），数据来源与写回是另一层。
 * 「谁能上传图片」这类判断散落在十几个地方时，改一次门槛就要满仓搜一遍，
 * 而且必然漏掉一处 —— 所以规则只有这一个入口。
 */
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

export interface TrustRule {
  level: number;
  name: string;
  /** 一组都不成立时不算达成。 */
  groups: TrustRuleGroup[];
}

export type TrustLevel = number;

/**
 * 纯函数：某一组条件是否全部满足。
 *
 * trust_level 条件查的是「已经达成了几级」，用调用方传进来的 reached
 * 而不是 stats —— 等级是累积事实，不是可以从统计现算出来的东西
 * （门槛会变，掉级又不允许，所以只能看已经记在库里的进度）。
 */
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

/**
 * 纯函数：从规则算出一个人的可达等级。
 *
 * 按等级从小到大求值：低等级的达成结果会立刻进入 reached，
 * 高等级的「已达成的信任等级」条件因此能引用它。
 * 引用了一个比自己更高的等级视为不成立（而不是报错）：
 * 后台允许先写规则再补前置档位，半成品配置不该让所有人卡死在 0 级。
 */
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

/**
 * 找循环依赖：只把「已达成的等级」条件算作依赖边。
 *
 * 从小到大求值时，引用更高等级的那条边事实上不会成立（那时它还没被求值），
 * 所以循环不会让计算发散；但配置写错了必须让人看见，否则管理员会困惑
 * 「为什么我设了条件却永远达不成」。
 */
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

/**
 * 按当前统计重算某个人的信任等级，必要时写回。
 *
 * 只在「可能产生影响统计的动作」之后调用（发主题、发回复、被点赞、读完一个主题），
 * 不在每个请求上算：每条条件都是一次聚合查询，而等级是给别人看的身份，
 * 晚几秒生效没有任何后果。
 *
 * 到最高等级时顺手把 member 升成 veteran（spec 2.1：信任等级达到 3 或由维护者授予）。
 * 只升不降：手工授予过的 veteran 不会因为某个统计掉下来就被收回。
 */
export async function refreshTrustLevel(userId: string): Promise<TrustLevel | null> {
  const rows = await db
    .select({
      postCount: sql<number>`(select count(*)::int from posts where posts.author_id = ${userId} and posts.state = 'visible')`,
      threadCount: sql<number>`(select count(*)::int from threads where threads.author_id = ${userId} and threads.deleted_at is null and threads.status <> 'archived')`,
      receivedLikes: sql<number>`(select count(*)::int from reactions inner join posts p on p.id = reactions.post_id where p.author_id = ${userId} and reactions.user_id <> ${userId})`,
      accountAgeDays: sql<number>`floor(extract(epoch from (now() - users.created_at)) / 86400)::int`,
      readThreadCount: sql<number>`(select count(*)::int from thread_reads tr where tr.user_id = ${userId})`,
      readSeconds: sql<number>`(select coalesce(sum(tr.seconds), 0)::int from thread_reads tr where tr.user_id = ${userId})`,
      trustLevel: users.trustLevel,
      role: users.role,
      titleId: users.titleId,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  const stats: TrustStats = {
    postCount: Number(row.postCount),
    threadCount: Number(row.threadCount),
    receivedLikes: Number(row.receivedLikes),
    accountAgeDays: Number(row.accountAgeDays),
    readThreadCount: Number(row.readThreadCount),
    readSeconds: Number(row.readSeconds),
  };

  const rules = await loadTrustRules();
  const { level, cycles } = evaluateTrustRules(rules, stats, row.trustLevel);
  if (cycles.length > 0) {
    // 规则本身写坏了：宁可什么都不做，也不要按半成品规则给人升级或降级。
    return row.trustLevel;
  }

  const topLevel = rules.reduce((max, rule) => Math.max(max, rule.level), 0);
  const promote = level >= topLevel && topLevel > 0 && row.role === "member";
  const improved = level > row.trustLevel;

  // 头衔和信任等级一起算：两者用的统计高度重叠，分开算等于把聚合各跑一遍。
  // 用户手选的头衔若已经不够格，pickTitle 会回落到够得到的最高一档。
  const chosen = pickTitle(await listTitles(), stats, row.titleId);
  const nextTitleId = chosen ? chosen.id : null;
  const titleChanged = nextTitleId !== row.titleId;

  // 只升不降：统计是活的，取消一个赞、隐藏一条楼层都会让算出来的等级变小。
  // 于是「发得好」可以被奖励，「今天没发」却不该被惩罚 —— 等级是身份，不是积分。
  if (!improved && !promote && !titleChanged) return row.trustLevel;

  await db
    .update(users)
    .set({
      ...(improved ? { trustLevel: level } : {}),
      ...(promote ? { role: "veteran" } : {}),
      ...(titleChanged ? { titleId: nextTitleId } : {}),
    })
    .where(eq(users.id, userId));

  return improved ? level : row.trustLevel;
}

/**
 * 记录「读过这个主题」。
 *
 * 由前端在离开主题页时上报停留秒数 —— 服务端拿不到「看了多久」，
 * 只能信任这个数字。所以要设上限：不设的话，一次上报 10 小时就能刷满读帖时长条件。
 * 上限就是 MAX_READ_SECONDS_PER_THREAD，只按「单次停留」封顶 ——
 * 这是刻意接受的不精确：要精确就得在服务端开一个「进入页面」的会话，
 * 而信任等级晚一天生效没有任何后果，不值得为它加一套会话状态。
 *
 * seconds 取「最长的一次停留」而不是累加：刷新页面会重新计一次，
 * 累加等于把「多刷几次」变成一条可刷的升级路径。
 */
export const MAX_READ_SECONDS_PER_THREAD = 3600;

/** 少于这个秒数不计：扫一眼标题就返回不算读过。 */
export const MIN_READ_SECONDS = 5;

export async function recordThreadRead(userId: string, threadId: string, seconds: number): Promise<void> {
  if (!Number.isFinite(seconds)) return;
  const clamped = Math.min(Math.floor(seconds), MAX_READ_SECONDS_PER_THREAD);
  if (clamped < MIN_READ_SECONDS) return;

  await db
    .insert(threadReads)
    .values({ userId, threadId, seconds: clamped, firstReadAt: new Date(), lastReadAt: new Date() })
    .onConflictDoUpdate({
      target: [threadReads.userId, threadReads.threadId],
      set: {
        // 只保留最长的一次停留：读得久的那次才说明真的读过。
        seconds: sql`greatest(${threadReads.seconds}, ${clamped})`,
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

/**
 * 某人距离下一档还差什么。
 *
 * 与 refreshTrustLevel 分开：那个会写库，这个只读并回答「我该做什么」。
 * 进度是给本人看的，所以读帖时长这类条件也要展示当前值 ——
 * 只显示「未达成」会让人不知道要去补哪一个。
 */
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
