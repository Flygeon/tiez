import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import {
  achievements,
  currencyAccounts,
  currencyTransactions,
  questClaims,
  quests,
  siteSettings,
  trustRules,
  userAchievements,
  users,
} from "../../db/schema.ts";
import { conflict, notFound, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { getWallet, grant } from "../currency/service.ts";
import { getSettings } from "../settings/service.ts";
import {
  loadTrustRules,
  loadTrustStats,
  refreshTrustLevel,
  TRUST_CONDITION_LABELS,
  type TrustStats,
} from "../user/trust.ts";

export type QuestPeriod = "daily" | "weekly";
export type QuestMetric =
  | "check_in"
  | "reply_post"
  | "give_like"
  | "read_thread"
  | "create_thread"
  | "receive_like";

export type AchievementCategory = "post" | "interact" | "streak" | "rare";
export type AchievementTier = "bronze" | "silver" | "gold";
export type AchievementMetric =
  | "thread_count"
  | "post_count"
  | "received_likes"
  | "read_thread_count"
  | "account_age_days"
  | "trust_level";

export const QUEST_METRIC_LABELS: Record<QuestMetric, string> = {
  check_in: "完成签到",
  reply_post: "发表回复",
  give_like: "点赞他人",
  read_thread: "阅读主题",
  create_thread: "发布主题",
  receive_like: "收到点赞",
};

export const ACHIEVEMENT_METRIC_LABELS: Record<AchievementMetric, string> = {
  thread_count: "累计发帖数",
  post_count: "累计回复数",
  received_likes: "累计获赞数",
  read_thread_count: "累计阅读主题数",
  account_age_days: "注册天数",
  trust_level: "达到信任等级",
};

export interface MatrixRow {
  id: string;
  label: string;
  hint?: string;
  /** key 为等级数字字符串（"guest" 或 "0","1","2","3"...），值为 "yes" | "no" | 自定义文案 */
  cells: Record<string, string>;
  /** 从哪一级开始开放或显著变宽（用于绿色高亮） */
  highlightFrom?: number;
}

export interface MatrixGroup {
  id: string;
  title: string;
  rows: MatrixRow[];
}

const DEFAULT_MATRIX: MatrixGroup[] = [
  {
    id: "reading",
    title: "阅读与浏览",
    rows: [
      {
        id: "read-public",
        label: "浏览公开主题与板块",
        cells: { guest: "yes", "0": "yes", "1": "yes", "2": "yes", "3": "yes" },
      },
      {
        id: "bookmark-sub",
        label: "收藏、关注与订阅",
        cells: { guest: "no", "0": "yes", "1": "yes", "2": "yes", "3": "yes" },
        highlightFrom: 0,
      },
      {
        id: "read-gate-view",
        label: "阅读带门槛的主题",
        hint: "作者可给主题设阅读门槛",
        cells: { guest: "公开主题", "0": "Lv 0 及以下", "1": "Lv 1 及以下", "2": "Lv 2 及以下", "3": "Lv 3 及以下" },
        highlightFrom: 1,
      },
    ],
  },
  {
    id: "posting",
    title: "发帖与互动",
    rows: [
      {
        id: "create-post",
        label: "发帖与回复",
        cells: { guest: "no", "0": "yes", "1": "yes", "2": "yes", "3": "yes" },
        highlightFrom: 0,
      },
      {
        id: "post-interval",
        label: "两次发主题间隔",
        cells: { guest: "no", "0": "10 分钟", "1": "1 分钟", "2": "不限", "3": "不限" },
        highlightFrom: 2,
      },
      {
        id: "daily-threads",
        label: "每天发主题上限",
        cells: { guest: "no", "0": "5 篇", "1": "20 篇", "2": "不限", "3": "不限" },
        highlightFrom: 2,
      },
      {
        id: "ext-links",
        label: "正文外部链接",
        cells: { guest: "no", "0": "每帖 2 个", "1": "不限", "2": "不限", "3": "不限" },
        highlightFrom: 1,
      },
      {
        id: "upload-image",
        label: "上传图片附件",
        hint: "单张不超过 5 MB",
        cells: { guest: "no", "0": "每帖 3 张", "1": "不限", "2": "不限", "3": "不限" },
        highlightFrom: 1,
      },
      {
        id: "daily-likes",
        label: "每天点赞次数",
        cells: { guest: "no", "0": "每天 20 次", "1": "每天 50 次", "2": "每天 100 次", "3": "每天 150 次" },
        highlightFrom: 1,
      },
      {
        id: "direct-message",
        label: "站内私信",
        cells: { guest: "no", "0": "只能回复", "1": "yes", "2": "yes", "3": "yes" },
        highlightFrom: 1,
      },
      {
        id: "read-gate-set",
        label: "给主题设阅读门槛",
        hint: "不能高于自己的信任等级",
        cells: { guest: "no", "0": "no", "1": "最高 Lv 1", "2": "最高 Lv 2", "3": "最高 Lv 3" },
        highlightFrom: 1,
      },
      {
        id: "join-lottery",
        label: "参与抽奖",
        cells: { guest: "no", "0": "no", "1": "yes", "2": "yes", "3": "yes" },
        highlightFrom: 1,
      },
      {
        id: "create-lottery",
        label: "发起抽奖",
        cells: { guest: "no", "0": "no", "1": "yes", "2": "yes", "3": "yes" },
        highlightFrom: 1,
      },
    ],
  },
  {
    id: "community",
    title: "社区建设与治理",
    rows: [
      {
        id: "create-tag",
        label: "创建新标签与举报内容",
        cells: { guest: "no", "0": "基础举报", "1": "yes", "2": "yes", "3": "yes" },
        highlightFrom: 2,
      },
      {
        id: "mark-solved",
        label: "协助标记他人提问最佳答案",
        cells: { guest: "no", "0": "no", "1": "no", "2": "no", "3": "yes" },
        highlightFrom: 3,
      },
      {
        id: "auto-veteran",
        label: "自动晋升资深成员（Veteran）",
        cells: { guest: "no", "0": "no", "1": "no", "2": "no", "3": "yes" },
        highlightFrom: 3,
      },
    ],
  },
];

const MATRIX_SETTING_KEY = "trust.matrix";

export async function loadMatrixGroups(): Promise<MatrixGroup[]> {
  const rows = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, MATRIX_SETTING_KEY))
    .limit(1);
  const raw = rows[0]?.value;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw as MatrixGroup[];
  }
  return DEFAULT_MATRIX;
}

export async function saveMatrixGroups(groups: MatrixGroup[]): Promise<MatrixGroup[]> {
  await db
    .insert(siteSettings)
    .values({ key: MATRIX_SETTING_KEY, value: groups })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value: groups, updatedAt: new Date() },
    });
  return groups;
}

/** 按站点时区算当前周期键：每日 YYYY-MM-DD，每周 YYYY-Www */
export function periodKeyOf(period: QuestPeriod, timezoneOffsetMinutes = 480, now = new Date()): string {
  const shifted = new Date(now.getTime() + timezoneOffsetMinutes * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  if (period === "daily") return `${y}-${m}-${d}`;

  // ISO 周号
  const date = new Date(Date.UTC(y, shifted.getUTCMonth(), shifted.getUTCDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

/** 推进任务进度（静默容错，绝不阻塞主业务）。 */
export async function recordQuestProgress(
  userId: string,
  metric: QuestMetric,
  delta = 1,
): Promise<void> {
  if (delta <= 0) return;
  try {
    const settings = await getSettings();
    const activeQuests = await db
      .select()
      .from(quests)
      .where(and(eq(quests.isActive, true), eq(quests.metric, metric)));

    if (activeQuests.length === 0) return;

    const now = new Date();
    for (const quest of activeQuests) {
      const period = quest.period === "weekly" ? "weekly" : "daily";
      const pKey = periodKeyOf(period, settings.timezoneOffset, now);

      const initialProgress = Math.min(delta, quest.target);
      const initialCompleted = delta >= quest.target ? now : null;
      await db.execute(sql`
        INSERT INTO quest_claims (user_id, quest_id, period_key, progress, completed_at, claimed_at)
        VALUES (
          ${userId},
          ${quest.id},
          ${pKey},
          ${initialProgress}::int,
          ${initialCompleted}::timestamptz,
          ${metric === "check_in" ? now : null}::timestamptz
        )
        ON CONFLICT (user_id, quest_id, period_key) DO UPDATE SET
          progress = LEAST(quest_claims.progress + ${delta}::int, ${quest.target}::int),
          completed_at = COALESCE(
            quest_claims.completed_at,
            CASE WHEN quest_claims.progress + ${delta}::int >= ${quest.target}::int THEN ${now}::timestamptz ELSE NULL END
          ),
          claimed_at = COALESCE(quest_claims.claimed_at, ${metric === "check_in" ? now : null}::timestamptz)
      `);
    }
  } catch (err) {
    // 任务进度记账失败不阻塞业务
    console.error("recordQuestProgress failed:", err);
  }
}

function statValueForAchievement(
  metric: string,
  stats: TrustStats,
  trustLevel: number,
): number {
  switch (metric) {
    case "thread_count":
      return stats.threadCount;
    case "post_count":
      return stats.postCount;
    case "received_likes":
      return stats.receivedLikes;
    case "read_thread_count":
      return stats.readThreadCount;
    case "account_age_days":
      return stats.accountAgeDays;
    case "trust_level":
      return trustLevel;
    default:
      return 0;
  }
}

/** 评估并解锁成就（静默容错）。 */
export async function evaluateAchievements(userId: string): Promise<void> {
  try {
    const [stats, userRows, activeAchievements, existingRows] = await Promise.all([
      loadTrustStats(userId),
      db.select({ trustLevel: users.trustLevel }).from(users).where(eq(users.id, userId)).limit(1),
      db.select().from(achievements).where(eq(achievements.isActive, true)),
      db.select({ achievementId: userAchievements.achievementId }).from(userAchievements).where(eq(userAchievements.userId, userId)),
    ]);

    if (!stats || !userRows[0]) return;
    const trustLevel = userRows[0].trustLevel;
    const unlockedSet = new Set(existingRows.map((r) => r.achievementId));
    const settings = await getSettings();

    for (const ach of activeAchievements) {
      if (unlockedSet.has(ach.id)) continue;
      const current = statValueForAchievement(ach.metric, stats, trustLevel);
      if (current < ach.target) continue;

      const inserted = await db
        .insert(userAchievements)
        .values({ userId, achievementId: ach.id })
        .onConflictDoNothing()
        .returning({ achievementId: userAchievements.achievementId });

      if (inserted.length > 0 && ach.rewardPoints > 0 && settings.currencyEnabled) {
        await grant({
          userId,
          currencyCode: settings.currencyDefaultCode,
          amount: ach.rewardPoints,
          type: "achievement_reward",
          referenceType: "achievement",
          referenceId: `ach:${ach.id}:${userId}`,
          description: `解锁成就：${ach.title}`,
        }).catch(() => {});
        await refreshTrustLevel(userId).catch(() => {});
      }
    }
  } catch {
    // 成就评估失败不阻塞业务
  }
}

export async function claimQuest(user: SessionUser, questId: string): Promise<{ claimedAt: string; rewardPoints: number }> {
  const [quest] = await db.select().from(quests).where(eq(quests.id, questId)).limit(1);
  if (!quest || !quest.isActive) throw notFound("任务不存在或已停用");

  const settings = await getSettings();
  const period: QuestPeriod = quest.period === "weekly" ? "weekly" : "daily";
  const pKey = periodKeyOf(period, settings.timezoneOffset);
  const now = new Date();

  const updated = await db.transaction(async (tx) => {
    const [claim] = await tx
      .select()
      .from(questClaims)
      .where(
        and(
          eq(questClaims.userId, user.id),
          eq(questClaims.questId, quest.id),
          eq(questClaims.periodKey, pKey),
        ),
      )
      .for("update")
      .limit(1);

    if (!claim || !claim.completedAt) {
      throw conflict("任务尚未完成，还不能领取奖励");
    }
    if (quest.metric === "check_in") {
      throw conflict("签到奖励已随签到发放");
    }
    if (claim.claimedAt) {
      throw conflict("本周期奖励已经领取过了");
    }

    await tx
      .update(questClaims)
      .set({ claimedAt: now })
      .where(
        and(
          eq(questClaims.userId, user.id),
          eq(questClaims.questId, quest.id),
          eq(questClaims.periodKey, pKey),
        ),
      );

    return true;
  });

  if (updated && quest.rewardPoints > 0 && settings.currencyEnabled) {
    await grant({
      userId: user.id,
      currencyCode: settings.currencyDefaultCode,
      amount: quest.rewardPoints,
      type: "quest_reward",
      referenceType: "quest",
      referenceId: `quest:${quest.id}:${pKey}:${user.id}`,
      description: `完成任务：${quest.title}`,
    }).catch(() => {});
    await refreshTrustLevel(user.id).catch(() => {});
  }

  return { claimedAt: now.toISOString(), rewardPoints: quest.rewardPoints };
}

export async function togglePinAchievement(
  user: SessionUser,
  achievementId: string,
  pinned: boolean,
): Promise<{ pinned: boolean }> {
  const [owned] = await db
    .select()
    .from(userAchievements)
    .where(and(eq(userAchievements.userId, user.id), eq(userAchievements.achievementId, achievementId)))
    .limit(1);

  if (!owned) throw notFound("尚未解锁该成就");

  if (pinned && !owned.pinned) {
    const pinnedRows = await db
      .select({ achievementId: userAchievements.achievementId })
      .from(userAchievements)
      .where(and(eq(userAchievements.userId, user.id), eq(userAchievements.pinned, true)));
    if (pinnedRows.length >= 3) {
      throw validationFailed("主页最多展示 3 个成就，请先取消一个已展示的成就");
    }
  }

  await db
    .update(userAchievements)
    .set({ pinned })
    .where(and(eq(userAchievements.userId, user.id), eq(userAchievements.achievementId, achievementId)));

  return { pinned };
}

export async function getProgressionMatrix(viewer: SessionUser | null) {
  const [ruleRows, groups] = await Promise.all([
    db.select().from(trustRules).orderBy(asc(trustRules.level)),
    loadMatrixGroups(),
  ]);

  let viewerLevel: number | null = null;
  if (viewer) {
    const [u] = await db.select({ trustLevel: users.trustLevel }).from(users).where(eq(users.id, viewer.id)).limit(1);
    viewerLevel = u?.trustLevel ?? 0;
  }

  return {
    viewerLevel,
    levels: ruleRows.map((r) => ({
      level: r.level,
      name: r.name,
      description: r.description,
      minPoints: r.minPoints,
    })),
    groups,
  };
}

export async function getProgressionOverview(user: SessionUser) {
  // 顺手同步一次成就状态，确保历史行为也能及时解锁
  await evaluateAchievements(user.id);

  const [settings, rules, stats, userRow, questRows, achRows, unlockedRows, recentTx, accRows] = await Promise.all([
    getSettings(),
    loadTrustRules(),
    loadTrustStats(user.id),
    db
      .select({
        trustLevel: users.trustLevel,
        role: users.role,
      })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1),
    db.select().from(quests).where(eq(quests.isActive, true)).orderBy(asc(quests.sortOrder)),
    db.select().from(achievements).where(eq(achievements.isActive, true)).orderBy(asc(achievements.sortOrder)),
    db.select().from(userAchievements).where(eq(userAchievements.userId, user.id)),
    db
      .select({
        id: currencyTransactions.id,
        amount: currencyTransactions.amount,
        type: currencyTransactions.type,
        description: currencyTransactions.description,
        createdAt: currencyTransactions.createdAt,
      })
      .from(currencyTransactions)
      .where(eq(currencyTransactions.userId, user.id))
      .orderBy(desc(currencyTransactions.createdAt))
      .limit(15),
    db
      .select({ balance: currencyAccounts.balance, totalEarned: currencyAccounts.totalEarned })
      .from(currencyAccounts)
      .where(
        and(
          eq(currencyAccounts.userId, user.id),
          eq(currencyAccounts.currencyCode, (await getSettings()).currencyDefaultCode),
        ),
      )
      .limit(1),
  ]);

  const currentLevel = userRow[0]?.trustLevel ?? 0;
  const points = {
    balance: accRows[0]?.balance ?? 0,
    totalEarned: accRows[0]?.totalEarned ?? 0,
  };
  const safeStats: TrustStats = stats ?? {
    postCount: 0,
    threadCount: 0,
    receivedLikes: 0,
    accountAgeDays: 0,
    readThreadCount: 0,
    readSeconds: 0,
  };

  const levels = rules.map((r) => ({
    level: r.level,
    name: r.name,
    description: r.description,
    minPoints: r.minPoints,
    reached: r.level <= currentLevel,
    groups: r.groups.map((g) => ({
      conditions: g.conditions.map((c) => {
        const current =
          c.type === "post_count"
            ? safeStats.postCount
            : c.type === "thread_count"
              ? safeStats.threadCount
              : c.type === "received_likes"
                ? safeStats.receivedLikes
                : c.type === "account_age_days"
                  ? safeStats.accountAgeDays
                  : c.type === "read_thread_count"
                    ? safeStats.readThreadCount
                    : c.type === "read_minutes"
                      ? Math.floor(safeStats.readSeconds / 60)
                      : currentLevel;
        return {
          type: c.type,
          label: TRUST_CONDITION_LABELS[c.type],
          target: c.value,
          current,
          met: current >= c.value,
        };
      }),
    })),
  }));

  const currentRule = levels.find((l) => l.level === currentLevel) ?? levels[0] ?? null;
  const nextRule = levels.find((l) => l.level > currentLevel) ?? null;

  const wallet = await getWallet(user);
  if (wallet.checkIn.todayDone) {
    await recordQuestProgress(user.id, "check_in");
  }

  const claims = await db.select().from(questClaims).where(eq(questClaims.userId, user.id));
  const claimMap = new Map(claims.map((c) => [`${c.questId}:${c.periodKey}`, c]));

  const questItems = questRows.map((q) => {
    const period: QuestPeriod = q.period === "weekly" ? "weekly" : "daily";
    const pKey = periodKeyOf(period, settings.timezoneOffset);
    const claim = claimMap.get(`${q.id}:${pKey}`);
    const progress = Math.min(claim?.progress ?? 0, q.target);
    return {
      id: q.id,
      slug: q.slug,
      title: q.title,
      period,
      metric: q.metric,
      target: q.target,
      progress,
      completed: Boolean(claim?.completedAt),
      claimed: Boolean(claim?.claimedAt),
      rewardPoints: q.rewardPoints,
      actionHref: q.actionHref,
      actionLabel: q.actionLabel,
    };
  });

  const unlockedMap = new Map(unlockedRows.map((r) => [r.achievementId, r]));
  const achievementItems = achRows.map((a) => {
    const owned = unlockedMap.get(a.id);
    const current = Math.min(statValueForAchievement(a.metric, safeStats, currentLevel), a.target);
    return {
      id: a.id,
      slug: a.slug,
      title: a.title,
      description: a.description,
      category: a.category as AchievementCategory,
      tier: a.tier as AchievementTier,
      metric: a.metric,
      target: a.target,
      current,
      rewardPoints: a.rewardPoints,
      unlocked: Boolean(owned),
      unlockedAt: owned ? owned.unlockedAt.toISOString() : null,
      pinned: owned ? owned.pinned : false,
    };
  });

  return {
    currentLevel,
    levelName: currentRule?.name ?? `Lv ${currentLevel}`,
    points,
    nextLevel: nextRule,
    levels,
    stats: safeStats,
    quests: questItems,
    achievements: achievementItems,
    pinnedCount: achievementItems.filter((a) => a.pinned).length,
    recentRewards: recentTx.map((tx) => ({
      id: tx.id,
      amount: tx.amount,
      type: tx.type,
      description: tx.description,
      createdAt: tx.createdAt.toISOString(),
    })),
  };
}

export async function getUserPublicAchievements(handle: string) {
  const [userRow] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.handle}) = lower(${handle})`)
    .limit(1);
  if (!userRow) throw notFound("成员不存在");

  const rows = await db
    .select({
      id: achievements.id,
      slug: achievements.slug,
      title: achievements.title,
      description: achievements.description,
      category: achievements.category,
      tier: achievements.tier,
      unlockedAt: userAchievements.unlockedAt,
      pinned: userAchievements.pinned,
    })
    .from(userAchievements)
    .innerJoin(achievements, eq(userAchievements.achievementId, achievements.id))
    .where(and(eq(userAchievements.userId, userRow.id), eq(achievements.isActive, true)))
    .orderBy(desc(userAchievements.pinned), desc(userAchievements.unlockedAt));

  // 成就墙：全部启用中的成就，未解锁的 unlockedAt 为 null
  const catalog = await db
    .select({
      id: achievements.id,
      title: achievements.title,
      description: achievements.description,
      category: achievements.category,
      tier: achievements.tier,
    })
    .from(achievements)
    .where(eq(achievements.isActive, true))
    .orderBy(achievements.sortOrder, achievements.createdAt);
  const unlockedAt = new Map(rows.map((r) => [r.id, r.unlockedAt.toISOString()]));

  return {
    totalUnlocked: rows.length,
    all: catalog.map((item) => ({ ...item, unlockedAt: unlockedAt.get(item.id) ?? null })),
    pinned: rows
      .filter((r) => r.pinned)
      .slice(0, 3)
      .map((r) => ({
        id: r.id,
        slug: r.slug,
        title: r.title,
        description: r.description,
        category: r.category,
        tier: r.tier,
        unlockedAt: r.unlockedAt.toISOString(),
      })),
  };
}

/* ---------- 后台管理 ---------- */

export async function listAdminProgression() {
  const [questRows, achRows, matrixGroups, ruleRows] = await Promise.all([
    db.select().from(quests).orderBy(asc(quests.sortOrder), asc(quests.createdAt)),
    db.select().from(achievements).orderBy(asc(achievements.sortOrder), asc(achievements.createdAt)),
    loadMatrixGroups(),
    db.select().from(trustRules).orderBy(asc(trustRules.level)),
  ]);

  return {
    quests: questRows,
    achievements: achRows,
    matrixGroups,
    levels: ruleRows.map((r) => ({ level: r.level, name: r.name, description: r.description })),
    questMetrics: QUEST_METRIC_LABELS,
    achievementMetrics: ACHIEVEMENT_METRIC_LABELS,
  };
}
