/**
 * 社区健康分。
 *
 * **纯函数，不访问数据库**：输入是一组已经算好的比率与中位数，输出 0–100。
 * 这样它能在单测里被穷举，而不用先造一整套数据。
 *
 * 公式来自 spec 13.3 的三个权重，但**先归一再扣分**：
 *   base  = 50 + 回复率×35 + 解决率×15        // 满分 100，无数据时 50
 *   score = base - 沉默率×30 - max(0,中位数-120)/60×2
 *
 * 偏离 spec 原文的三处，全部是单测抓出来的：
 *
 * 1. **扣分不能被钳位吃掉**。原文 `100 - 沉默率×30 + 回复率×20 + 解决率×10`
 *    满分 130，夹到 100 之后「健康社区 + 首回复四小时」仍是 100 ——
 *    指标失去区分度。改成先算 base 再扣。
 *
 * 2. **两端都要能到达**。基线取 70 时最差情况还有 10.7 分（归不了零）；
 *    基线取 50 而加分仍是 20+10 时，最好只到 80（到不了满分）。
 *    所以基线 50 + 加分 35/15：满分正好 100，全崩正好 0。
 *    权重比例保持一致（回复率的权重仍是解决率的 2 倍多）。
 *
 * 3. **缺数据落在 50**，是「还看不清」的中性表达 —— 不是「很差」。
 *
 * 不落库：健康分是一个会随判断变化的结论，不是事实。
 * 存进去之后，改一次公式就要写一次数据迁移。
 */

export interface HealthInput {
  /** 有 ≥1 条回复的主题 / 新主题。0–1。没有新主题时传 null。 */
  replyRate: number | null;
  /** 新主题到第一条他人回复的分钟数中位数。没有数据时传 null。 */
  medianFirstReplyMinutes: number | null;
  /** 被采纳最佳答案的主题 / 新主题。0–1。 */
  solveRate: number | null;
  /** 0 回复的主题占比。0–1。 */
  silentRate: number | null;
}

export interface HealthResult {
  score: number;
  /** 一句话结论，给界面直接用。 */
  verdict: string;
  /** 各项对总分的贡献，便于解释「为什么是这个分」。 */
  breakdown: {
    base: number;
    silencePenalty: number;
    firstReplyPenalty: number;
    replyBonus: number;
    solveBonus: number;
  };
}

/**
 * 缺失数据的处理：当作「不扣分也不加分」。
 *
 * 新站第一天没有中位数、没有沉默率，这是正常的 —— 把一个刚开张的社区
 * 打成 40 分会让人以为它已经不行了。缺数据时只算有依据的部分。
 */
function ratio(value: number | null): number {
  if (value === null || !Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), 1);
}

export function computeHealth(input: HealthInput): HealthResult {
  const replyRate = ratio(input.replyRate);
  const solveRate = ratio(input.solveRate);
  const silentRate = ratio(input.silentRate);
  const median = input.medianFirstReplyMinutes;

  // 只有「有中位数」时才扣分：null 表示「还不知道」，不是「等得太久」。
  const firstReplyPenalty =
    median === null || !Number.isFinite(median)
      ? 0
      : (Math.max(0, median - 120) / 60) * 2;

  // 权重按 35/15 而不是 20/10：基线降到 50 之后，加分必须能补满到 100。
  // 比例保持不变 —— 回复率的权重仍是解决率的两倍多（有人接比有结论更基础）。
  const replyBonus = replyRate * 35;
  const solveBonus = solveRate * 15;

  // 50 是不加分也不扣分的基线：既让「三项全崩」能真正归零，
  // 又让「数据还没攒出来」的新站落在中性位置而不是低分区。
  const base = 50 + replyBonus + solveBonus;
  const silencePenalty = silentRate * 30;

  const raw = base - silencePenalty - firstReplyPenalty;
  const score = Math.round(Math.min(Math.max(raw, 0), 100) * 10) / 10;

  return {
    score,
    verdict: verdictOf(score, { replyRate, silentRate, median }),
    breakdown: {
      base: round1(base),
      silencePenalty: round1(silencePenalty),
      firstReplyPenalty: round1(firstReplyPenalty),
      replyBonus: round1(replyBonus),
      solveBonus: round1(solveBonus),
    },
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * 结论文案。
 *
 * 优先说「最需要关注的那件事」，而不是笼统地说「很好 / 一般」。
 * 一个维护者看到「沉默率偏高」比看到「67 分」更知道该做什么。
 */
function verdictOf(
  score: number,
  context: { replyRate: number; silentRate: number; median: number | null },
): string {
  if (context.silentRate >= 0.3) return "沉默率偏高：有不少提问一直没人回应";
  if (context.median !== null && context.median > 240) return "首回复偏慢：新问题平均要等四小时以上";
  if (context.replyRate < 0.5) return "回复率偏低：一半以上的新主题没有人接";
  if (score >= 85) return "社区运转良好";
  if (score >= 70) return "整体健康，有局部需要留意";
  if (score >= 50) return "有几项指标在拖后腿";
  return "需要认真处理：多个指标同时偏低";
}