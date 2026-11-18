import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";

/**
 * 积分账本的集成测试。
 *
 * **为什么要它**：积分是可被用户套利的数字 —— 重复点赞、连续签到、
 * 打赏给自己，每一种都能刷。这些规则错了不会抛异常，只会安静地多发钱，
 * 而多发出去的钱删不回来。所以每一条规则都要有断言盯着。
 *
 * **为什么必须用真数据库**：账本的正确性全靠事务与唯一约束
 * （check_ins 的主键、currency_accounts 的唯一索引、带条件的 UPDATE）。
 * mock 掉数据库，测的就不是这套机制了。
 *
 * 清理复用 admin-settings.test.mjs 的约定：handle 前缀 c\_%，
 * 串行跑（package.json 的 --test-concurrency=1）避免跨文件互删。
 */

const PASSWORD = "test-password-12345";

const accounts = [
  { handle: "c_admin", role: "admin", id: "" },
  { handle: "c_alice", role: "member", id: "" },
  { handle: "c_bob", role: "member", id: "" },
];

let app;
let boardId = "";
const jars = new Map();
const csrfTokens = new Map();

function cookiesOf(handle) {
  const jar = jars.get(handle);
  assert.ok(jar, "没有 " + handle + " 的会话");
  return jar;
}

async function write(handle, method, url, payload) {
  const token = csrfTokens.get(handle);
  return app.inject({
    method,
    url,
    cookies: cookiesOf(handle),
    headers: token ? { "x-csrf-token": token } : {},
    ...(payload === undefined ? {} : { payload }),
  });
}

async function read(handle, url) {
  return app.inject({
    method: "GET",
    url,
    ...(handle ? { cookies: cookiesOf(handle) } : {}),
  });
}

async function setSettings(values) {
  const res = await write("c_admin", "PUT", "/api/admin/settings", { values });
  assert.equal(res.statusCode, 200, "改设置失败：" + res.body);
}

async function cleanup() {
  const uid = "(select id from users where handle like 'c\\_%')";
  await db.execute(sql.raw("delete from currency_transactions where user_id in " + uid));
  await db.execute(sql.raw("delete from currency_accounts where user_id in " + uid));
  await db.execute(sql.raw("delete from check_ins where user_id in " + uid));
  await db.execute(sql.raw("delete from post_rewards where from_user_id in " + uid));
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(sql.raw("delete from reactions where user_id in " + uid));
  await db.execute(sql.raw("delete from notifications where user_id in " + uid));
  await db.execute(sql.raw("delete from posts where author_id in " + uid));
  await db.execute(sql.raw("delete from threads where author_id in " + uid));
  await db.execute(sql.raw("delete from site_settings"));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 'c\\_%'"
  ));
}

before(async () => {
  const reachable = await pingDb();
  assert.ok(reachable, "测试需要数据库；请先 npm run db:migrate");

  app = await buildServer();
  await app.ready();
  await cleanup();

  const boardRows = await db.select({ id: boards.id }).from(boards).limit(1);
  boardId = boardRows[0]?.id ?? "";
  assert.ok(boardId, "测试需要至少一个板块；请先 npm run db:seed");

  const passwordHash = await hashPassword(PASSWORD);
  for (const account of accounts) {
    const rows = await db
      .insert(users)
      .values({
        handle: account.handle,
        displayName: account.handle,
        email: account.handle + "@test.invalid",
        passwordHash,
        role: account.role,
        trustLevel: account.role === "member" ? 1 : 3,
      })
      .returning({ id: users.id });
    account.id = rows[0].id;

    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { identifier: account.handle, password: PASSWORD },
    });
    assert.equal(login.statusCode, 200, account.handle + " 登录失败");

    const jar = {};
    for (const cookie of login.cookies) jar[cookie.name] = cookie.value;
    jars.set(account.handle, jar);

    const tokenRes = await app.inject({ method: "GET", url: "/api/csrf-token", cookies: jar });
    for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
    csrfTokens.set(account.handle, JSON.parse(tokenRes.body).token);
  }
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

async function walletOf(handle) {
  const res = await read(handle, "/api/currency/wallet");
  assert.equal(res.statusCode, 200, res.body);
  return JSON.parse(res.body);
}

async function balanceOf(handle) {
  const wallet = await walletOf(handle);
  const points = wallet.balances.find((row) => row.currencyCode === "points");
  return points?.balance ?? 0;
}

async function createThread(handle, title) {
  const res = await write(handle, "POST", "/api/threads", {
    boardId,
    title,
    bodyHtml: "<p>积分测试正文</p>",
    tags: [],
  });
  assert.equal(res.statusCode, 201, res.body);
  return JSON.parse(res.body);
}

describe("钱包与自动加分", () => {
  test("发主题后按设置入账，发回复再入账一笔", async () => {
    await setSettings({ "currency.earnOnThread": 5, "currency.earnOnReply": 2 });

    const created = await createThread("c_alice", "积分自动加分主题");

    const afterThread = await balanceOf("c_alice");
    assert.equal(afterThread, 5, "发主题应入账 5");

    const reply = await write("c_bob", "POST", `/api/threads/${created.threadId}/posts`, {
      bodyHtml: "<p>我来回复一下</p>",
    });
    assert.equal(reply.statusCode, 201, reply.body);

    assert.equal(await balanceOf("c_bob"), 2, "发回复应入账 2");

    const wallet = await walletOf("c_alice");
    const points = wallet.balances.find((row) => row.currencyCode === "points");
    assert.equal(points.totalEarned, 5, "累计获得不该被支出影响");
    assert.equal(points.totalSpent, 0);
  });

  test("同一层反复点赞只加一次分，取消也不扣", async () => {
    await setSettings({ "currency.earnOnLike": 1 });

    // 首楼才是 c_alice 的楼层（发主题的人）。用 c_bob 发的回复去测「别人的楼被赞」，
    // 作者就是 c_bob 自己 —— 那正好落进「自己赞自己不加分」的分支里，测不出想去重的东西。
    const created = await createThread("c_alice", "积分点赞去重主题");
    const postId = created.postId;

    const before = await balanceOf("c_alice");

    // 第一轮：从没赞过 → 赞，这一次应该加分。
    // 之后的重放（重复 true、取消再赞）都不该再产生一笔 —— 加分只在「无 → 有」的跳变上发生。
    for (let i = 0; i < 3; i += 1) {
      await write("c_bob", "PUT", `/api/posts/${postId}/reaction`, { pressed: true });
      await write("c_bob", "PUT", `/api/posts/${postId}/reaction`, { pressed: false });
    }
    await write("c_bob", "PUT", `/api/posts/${postId}/reaction`, { pressed: true });

    const afterLikes = await balanceOf("c_alice");
    assert.equal(afterLikes - before, 1, "同一个人对同一层反复点赞只能加 1 分");

    // 自己赞自己不加速：编辑器里点自己的楼层是常事，不该成为刷分入口。
    const selfBefore = await balanceOf("c_bob");
    await write("c_bob", "PUT", `/api/posts/${postId + ""}/reaction`, { pressed: false });
    const selfCreate = await createThread("c_bob", "自己赞自己");
    const selfPost = await write("c_bob", "POST", `/api/threads/${selfCreate.threadId}/posts`, {
      bodyHtml: "<p>自己的楼层</p>",
    });
    const selfPostId = JSON.parse(selfPost.body).id;
    const selfAfterThread = await balanceOf("c_bob");
    await write("c_bob", "PUT", `/api/posts/${selfPostId}/reaction`, { pressed: true });
    assert.equal(await balanceOf("c_bob"), selfAfterThread, "自己赞自己不该加分");
    assert.ok(selfAfterThread >= selfBefore);
  });

  test("每日上限生效后不再加分", async () => {
    await setSettings({ "currency.earnOnThread": 10, "currency.earnDailyCap": 10 });

    await createThread("c_alice", "上限内的第一帖");
    const first = await balanceOf("c_alice");

    await createThread("c_alice", "上限外的第二帖");
    assert.equal(await balanceOf("c_alice"), first, "超过每日上限后不该继续入账");

    await setSettings({ "currency.earnDailyCap": 0 });
  });
});

describe("签到", () => {
  test("签到一次入账，第二次被拒", async () => {
    await setSettings({ "currency.checkInBase": 10, "currency.checkInStreakBonus": 5 });

    const before = await balanceOf("c_bob");
    const first = await write("c_bob", "POST", "/api/currency/check-in");
    assert.equal(first.statusCode, 200, first.body);
    const payload = JSON.parse(first.body);
    assert.equal(payload.amount, 10, "首次签到按基础奖励");
    assert.equal(payload.streak, 1);
    assert.equal(await balanceOf("c_bob"), before + 10);

    const second = await write("c_bob", "POST", "/api/currency/check-in");
    assert.equal(second.statusCode, 409, "同一天不该能签第二次");

    const wallet = await walletOf("c_bob");
    assert.equal(wallet.checkIn.todayDone, true);
    assert.equal(wallet.checkIn.streak, 1);
  });

  test("关闭签到后接口拒绝", async () => {
    await setSettings({ "currency.checkInEnabled": false });
    const res = await write("c_alice", "POST", "/api/currency/check-in");
    assert.equal(res.statusCode, 403, res.body);
    await setSettings({ "currency.checkInEnabled": true });
  });
});

describe("打赏", () => {
  test("打赏作者：自己扣、作者加，余额不足被拒", async () => {
    await setSettings({ "currency.rewardEnabled": true, "currency.rewardMin": 1, "currency.rewardMax": 1000 });

    const created = await createThread("c_alice", "打赏主题");
    const authorBefore = await balanceOf("c_alice");
    const fanBefore = await balanceOf("c_bob");
    assert.ok(fanBefore >= 5, "打赏前得先有余额");

    const res = await write("c_bob", "POST", `/api/threads/${created.threadId}/posts`, {
      bodyHtml: "<p>被打赏的楼层</p>",
    });
    const postId = JSON.parse(res.body).id;

    // 自己发的回复，作者是自己 —— 打赏它应该被拒。先确认这条，用它当「不能打赏自己」的正面证据。
    const selfReplyReward = await write("c_bob", "POST", `/api/posts/${postId}/reward`, {
      amount: 5,
    });
    assert.equal(selfReplyReward.statusCode, 422, "不该能打赏自己的回复：" + selfReplyReward.body);

    // 真正打赏别人的楼层：用主题首楼（作者是 c_alice）。
    const reward = await write("c_bob", "POST", `/api/posts/${created.postId}/reward`, {
      amount: 5,
      message: "写得好",
    });
    assert.equal(reward.statusCode, 201, reward.body);

    const fanAfterReply = await balanceOf("c_bob");
    assert.equal(await balanceOf("c_alice"), authorBefore + 5, "作者应收到 5 分");
    assert.equal(fanAfterReply, fanBefore - 5 + 2, "打赏人扣 5；同一请求里没有别的入账，回复的 2 分已在发帖时入账");

    const tooMuch = await write("c_bob", "POST", `/api/posts/${created.postId}/reward`, {
      amount: 999_999,
    });
    assert.ok(tooMuch.statusCode >= 400, "超过上限应被拒");

    // 打赏自己：有余额也不行。
    await setSettings({ "currency.rewardEnabled": true });
    await write("c_admin", "POST", "/api/admin/currency/adjust", {
      userId: accounts[1].id,
      currencyCode: "points",
      amount: 100,
      reason: "测试发放",
    });
    const selfCreate = await createThread("c_alice", "自我打赏主题");
    const selfPost = await write("c_alice", "POST", `/api/threads/${selfCreate.threadId}/posts`, {
      bodyHtml: "<p>自己的楼层</p>",
    });
    const selfReward = await write(
      "c_alice",
      "POST",
      `/api/posts/${JSON.parse(selfPost.body).id}/reward`,
      { amount: 5 },
    );
    assert.equal(selfReward.statusCode, 422, "不该能打赏自己：" + selfReward.body);
  });
});

describe("后台", () => {
  test("普通成员不能改货币，管理员可以增减", async () => {
    const denied = await write("c_alice", "POST", "/api/admin/currency/adjust", {
      userId: accounts[2].id,
      currencyCode: "points",
      amount: 10,
    });
    assert.equal(denied.statusCode, 403);

    const before = await balanceOf("c_bob");
    const granted = await write("c_admin", "POST", "/api/admin/currency/adjust", {
      userId: accounts[2].id,
      currencyCode: "points",
      amount: 25,
      reason: "活动奖励",
    });
    assert.equal(granted.statusCode, 200, granted.body);
    assert.equal(await balanceOf("c_bob"), before + 25);

    const deducted = await write("c_admin", "POST", "/api/admin/currency/adjust", {
      userId: accounts[2].id,
      currencyCode: "points",
      amount: -5,
    });
    assert.equal(deducted.statusCode, 200, deducted.body);
    assert.equal(await balanceOf("c_bob"), before + 20);

    const overdraft = await write("c_admin", "POST", "/api/admin/currency/adjust", {
      userId: accounts[2].id,
      currencyCode: "points",
      amount: -99_999_999,
    });
    assert.equal(overdraft.statusCode, 422, "不许扣成负数");
  });

  test("等级档位可改，个人主页能读到等级", async () => {
    const levels = await read("c_admin", "/api/admin/currency/levels");
    assert.equal(levels.statusCode, 200, levels.body);
    const tiers = JSON.parse(levels.body).tiers;
    assert.ok(tiers.length >= 2, "种子应有多个等级");

    const level = await read(null, "/api/currency/levels/c_alice");
    assert.equal(level.statusCode, 200, level.body);
    const payload = JSON.parse(level.body).level;
    assert.ok(payload, "应返回等级");
    assert.equal(typeof payload.level, "number");
    assert.ok(payload.level >= 1);
  });

  test("流水可查，含管理员发放记录", async () => {
    const res = await read("c_admin", "/api/admin/currency/transactions?limit=20");
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.ok(body.total > 0);
    assert.ok(
      body.transactions.some((tx) => tx.type === "admin_grant"),
      "应能查到刚才的手动发放",
    );
  });
});
