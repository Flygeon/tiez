/** 社区健康分：纯函数、不访问数据库，输出 0–100，按 spec 13.3 公式先归一再扣分 */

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

/** 缺数据按不扣分也不加分处理，避免新站被误判为低分 */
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

  // 权重 35/15 而非 20/10：基线 50 时加分必须能补满 100，且回复率权重仍是解决率两倍多
  const replyBonus = replyRate * 35;
  const solveBonus = solveRate * 15;

  // 基线 50：三项全崩能归零，数据未攒出的新站也落在中性位置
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

/** 结论文案优先说最需要关注的那件事，而非笼统的很好 / 一般 */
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