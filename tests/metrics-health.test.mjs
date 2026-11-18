import assert from "node:assert/strict";
import test from "node:test";
import { computeHealth } from "../apps/api/src/modules/metrics/health.ts";

/**
 * 健康分是纯函数，必须能被穷举测试（spec 13.3 的硬要求）。
 *
 * 重点覆盖三类：满分、零分、缺数据。
 * 缺数据那组最关键 —— 新站第一天什么数据都没有，不该被打成低分。
 */

test("完整健康的社区得满分", () => {
  const result = computeHealth({
    replyRate: 1,
    medianFirstReplyMinutes: 10,
    solveRate: 1,
    silentRate: 0,
  });
  // base = 70 + 20 + 10 = 100，无扣分。
  assert.equal(result.score, 100);
  assert.equal(result.verdict, "社区运转良好");
  assert.equal(result.breakdown.base, 100);
  assert.equal(result.breakdown.silencePenalty, 0);
});

test("三项全崩时归零", () => {
  const result = computeHealth({
    replyRate: 0,
    medianFirstReplyMinutes: 1000,
    solveRate: 0,
    silentRate: 1,
  });
  assert.equal(result.score, 0);
  assert.equal(result.breakdown.silencePenalty, 30);
  assert.ok(result.breakdown.firstReplyPenalty > 29);
  assert.match(result.verdict, /沉默率偏高/);
});

test("缺数据不扣分，落在中性基线", () => {
  const result = computeHealth({
    replyRate: null,
    medianFirstReplyMinutes: null,
    solveRate: null,
    silentRate: null,
  });
  assert.equal(result.score, 50);
  assert.equal(result.breakdown.firstReplyPenalty, 0);
  assert.equal(result.breakdown.silencePenalty, 0);
});

test("首回复超过两小时开始线性扣分，且扣分不被钳位吃掉", () => {
  const atTwoHours = computeHealth({
    replyRate: 1,
    medianFirstReplyMinutes: 120,
    solveRate: 1,
    silentRate: 0,
  });
  const atFourHours = computeHealth({
    replyRate: 1,
    medianFirstReplyMinutes: 240,
    solveRate: 1,
    silentRate: 0,
  });

  assert.equal(atTwoHours.breakdown.firstReplyPenalty, 0);
  assert.equal(atTwoHours.score, 100);
  // (240-120)/60*2 = 4 分，从 100 扣到 96 —— 这一条正是旧公式抓不到的。
  assert.equal(atFourHours.breakdown.firstReplyPenalty, 4);
  assert.equal(atFourHours.score, 96);
});

test("分数夹在 0 到 100 之间", () => {
  const over = computeHealth({
    replyRate: 1,
    medianFirstReplyMinutes: 0,
    solveRate: 1,
    silentRate: 0,
  });
  assert.ok(over.score <= 100);

  const under = computeHealth({
    replyRate: 0,
    medianFirstReplyMinutes: 100000,
    solveRate: 0,
    silentRate: 1,
  });
  assert.ok(under.score >= 0);
});

test("沉默率过半时优先给出沉默结论", () => {
  const result = computeHealth({
    replyRate: 0.4,
    medianFirstReplyMinutes: 30,
    solveRate: 0.2,
    silentRate: 0.6,
  });
  assert.match(result.verdict, /沉默率偏高/);
});
