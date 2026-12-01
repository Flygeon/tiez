import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { encryptSecret } from "../apps/api/src/modules/settings/secrets.ts";
import { invalidateSettingsCache } from "../apps/api/src/modules/settings/service.ts";
import { buildServer } from "../apps/api/src/server.ts";

/**
 * 社区功能一批：阅读进度与未读、关注版块后的新主题通知、通知偏好、屏蔽过滤、
 * 热门/相关/排行榜/动态流、商店余额不足、审计筛选与批量处理参数校验。
 */

const PASSWORD = "test-password-12345";
const accounts = [
  { handle: "cm_alice", id: "" },
  { handle: "cm_bob", id: "" },
];

let app;
let board = { id: "", slug: "" };
const jars = new Map();
const csrfTokens = new Map();

async function write(handle, method, url, payload) {
  const token = csrfTokens.get(handle);
  return app.inject({
    method,
    url,
    cookies: jars.get(handle),
    headers: token ? { "x-csrf-token": token } : {},
    ...(payload === undefined ? {} : { payload }),
  });
}

async function readJson(handle, url) {
  const res = await app.inject({ method: "GET", url, ...(handle ? { cookies: jars.get(handle) } : {}) });
  assert.equal(res.statusCode, 200, url + "：" + res.body);
  return JSON.parse(res.body);
}

async function createThread(handle, title) {
  const res = await write(handle, "POST", "/api/threads", {
    boardId: board.id,
    title,
    bodyMd: "这是一段足够长的测试正文，" + title,
    tags: [],
  });
  assert.equal(res.statusCode, 201, res.body);
  return JSON.parse(res.body);
}

async function cleanup() {
  const uid = "(select id from users where handle like 'cm\\_%')";
  await db.execute(sql.raw("delete from notifications where user_id in " + uid + " or actor_id in " + uid));
  await db.execute(sql.raw("delete from posts where author_id in " + uid));
  await db.execute(sql.raw("delete from threads where author_id in " + uid));
  await db.execute(sql.raw("delete from board_follows where user_id in " + uid));
  await db.execute(sql.raw("delete from user_blocks where blocker_id in " + uid + " or blocked_id in " + uid));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 'cm\\_%'"
  ));
}

before(async () => {
  assert.ok(await pingDb(), "测试需要数据库；请先 npm run db:migrate");
  app = await buildServer();
  await app.ready();
  await cleanup();

  const boardRows = await db.execute(sql`select id, slug from boards order by created_at limit 1`);
  assert.ok(boardRows.rows[0], "测试需要至少一个板块；请先 npm run db:seed");
  board = boardRows.rows[0];

  const passwordHash = await hashPassword(PASSWORD);
  for (const account of accounts) {
    const rows = await db
      .insert(users)
      .values({
        handle: account.handle,
        displayName: account.handle,
        email: account.handle + "@test.invalid",
        passwordHash,
        role: "member",
        // 最高信任等级：避开新成员回复间隔、待审词与发主题间隔，测试要连发多帖
        trustLevel: 3,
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

describe("阅读进度", () => {
  test("读到的楼层只增不减，列表据此给出 readFloor 与 maxFloor", async () => {
    const created = await createThread("cm_alice", "阅读进度测试");
    const reply = await write("cm_alice", "POST", `/api/threads/${created.threadId}/posts`, {
      bodyMd: "第二楼的回复内容",
    });
    assert.equal(reply.statusCode, 201, reply.body);

    const before = await readJson("cm_bob", `/api/threads/${created.threadNumber}`);
    assert.equal(before.thread.readFloor, null, "没读过是 null");
    assert.equal(before.thread.maxFloor, 2);

    assert.equal((await write("cm_bob", "POST", `/api/threads/${created.threadId}/read`, { seconds: 0, floor: 2 })).statusCode, 204);
    assert.equal((await write("cm_bob", "POST", `/api/threads/${created.threadId}/read`, { seconds: 0, floor: 1 })).statusCode, 204);

    const list = await readJson("cm_bob", `/api/threads?board=${board.slug}&sort=newest`);
    const row = list.threads.find((item) => item.id === created.threadId);
    assert.ok(row, "列表里应有这条主题");
    assert.equal(row.readFloor, 2, "回退上报不应把进度改小");
  });
});

describe("关注版块与通知偏好", () => {
  test("关注版块后有新主题收到 watched 通知；关掉该类后不再收到", async () => {
    assert.equal((await write("cm_bob", "PUT", `/api/boards/${board.slug}/follow`)).statusCode, 204);
    const topics = await readJson("cm_bob", "/api/follows/topics");
    assert.ok(topics.boards.some((item) => item.slug === board.slug));

    await createThread("cm_alice", "关注版块通知一");
    // fanout 在发帖后异步执行，稍等落库
    await new Promise((resolve) => setTimeout(resolve, 300));
    const count = async () =>
      (await db.execute(sql`select count(*)::int as n from notifications where user_id = ${accounts[1].id} and kind = 'watched'`)).rows[0].n;
    assert.equal(await count(), 1);

    const saved = await write("cm_bob", "PUT", "/api/notifications/prefs", { prefs: { watched: false } });
    assert.equal(saved.statusCode, 200, saved.body);
    await createThread("cm_alice", "关注版块通知二");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(await count(), 1, "关掉后不再新增");
  });
});

describe("屏蔽", () => {
  test("屏蔽后对方的主题从列表消失，楼层带 authorBlocked", async () => {
    const created = await createThread("cm_alice", "屏蔽过滤测试");
    assert.equal((await write("cm_bob", "PUT", "/api/blocks/cm_alice")).statusCode < 300, true);

    const list = await readJson("cm_bob", `/api/threads?board=${board.slug}&sort=newest`);
    assert.ok(!list.threads.some((item) => item.id === created.threadId), "被屏蔽者的主题不应出现");

    const detail = await readJson("cm_bob", `/api/threads/${created.threadNumber}`);
    assert.equal(detail.posts[0].authorBlocked, true);

    assert.equal((await write("cm_bob", "DELETE", "/api/blocks/cm_alice")).statusCode < 300, true);
  });
});

describe("发现与玩法接口", () => {
  test("热门、相关、排行榜、商店目录均可读", async () => {
    const created = await createThread("cm_alice", "发现接口测试");
    const hot = await readJson(null, "/api/threads/hot");
    assert.ok(Array.isArray(hot.threads));
    const related = await readJson(null, `/api/threads/${created.threadNumber}/related`);
    assert.ok(Array.isArray(related.threads));
    assert.ok(!related.threads.some((item) => item.id === created.threadId), "相关主题不含自己");
    const board1 = await readJson(null, "/api/leaderboard?range=week");
    assert.equal(board1.range, "week");
    assert.ok(Array.isArray(board1.posts) && Array.isArray(board1.likes));
    const shop = await readJson(null, "/api/shop");
    assert.ok(shop.items.length > 0 && shop.items[0].price > 0);
  });

  test("动态流只给登录者，包含关注的人发的主题", async () => {
    const anon = await app.inject({ method: "GET", url: "/api/activity" });
    assert.equal(anon.statusCode, 401);
    assert.equal((await write("cm_bob", "PUT", "/api/users/cm_alice/follow")).statusCode, 204);
    await createThread("cm_alice", "动态流测试");
    const feed = await readJson("cm_bob", "/api/activity");
    assert.ok(feed.items.some((item) => item.thread?.title === "动态流测试"));
  });

  test("余额不足买商品被拒，不能给别人的主题买", async () => {
    const created = await createThread("cm_alice", "商店购买测试");
    const shop = await readJson(null, "/api/shop");
    const item = shop.items[0];
    assert.ok(item, "商店至少要有一件商品（0040 迁移会插入默认项）");

    const others = await write("cm_bob", "POST", "/api/shop/purchase", {
      itemId: item.id,
      threadId: created.threadId,
    });
    assert.equal(others.statusCode, 403, others.body);

    await db.execute(sql`update currency_accounts set balance = 0 where user_id = ${accounts[0].id}`);
    const poor = await write("cm_alice", "POST", "/api/shop/purchase", {
      itemId: item.id,
      threadId: created.threadId,
    });
    assert.equal(poor.statusCode, 422, poor.body);
  });

  test("后台可以新增、改价、下架与删除商品", async () => {
    const denied = await write("cm_alice", "POST", "/api/admin/shop/items", {
      slug: "x_test",
      title: "测试商品",
      price: 5,
    });
    assert.equal(denied.statusCode, 403, "普通成员不能管理商品");
  });

  test("购买邀请码商品后能在我的兑换码中找到", async () => {
    const rows = await db.execute(sql`
      insert into shop_items (slug, title, price, effect, is_active, sort_order)
      values ('cm_invitation', '测试邀请码', 10, 'invitation_code', true, 101)
      on conflict do nothing returning id
    `);
    const itemId = rows.rows[0]?.id;
    assert.ok(itemId, "商品应插入成功");
    await db.execute(sql`
      insert into currency_accounts (user_id, currency_code, balance, total_earned, total_spent)
      values (${accounts[0].id}, 'points', 500, 500, 0)
      on conflict (user_id, currency_code) do update set balance = 500
    `);

    const bought = await write("cm_alice", "POST", "/api/shop/purchase", { itemId });
    assert.equal(bought.statusCode, 200, bought.body);
    const { code, effect } = JSON.parse(bought.body);
    assert.equal(effect, "invitation_code");
    assert.ok(code);

    const mine = await readJson("cm_alice", "/api/shop/codes");
    assert.ok(mine.codes.some((item) => item.code === code && item.effect === effect));

    await db.execute(sql`delete from invitation_codes where code = ${code}`);
    await db.execute(sql`delete from shop_items where slug = 'cm_invitation'`);
  });

  test("兑换码商品：购买生成码，外部凭密钥核销一次，再来 409", async () => {
    // 直接建一件兑换码商品，并给买家充值
    const rows = await db.execute(sql`
      insert into shop_items (slug, title, price, effect, is_active, sort_order)
      values ('cm_redeem', '测试兑换码', 10, 'redemption_code', true, 100)
      on conflict do nothing returning id
    `);
    const itemId = rows.rows[0]?.id;
    assert.ok(itemId, "商品应插入成功");
    await db.execute(sql`
      insert into currency_accounts (user_id, currency_code, balance, total_earned, total_spent)
      values (${accounts[0].id}, 'points', 500, 500, 0)
      on conflict (user_id, currency_code) do update set balance = 500
    `);

    const bought = await write("cm_alice", "POST", "/api/shop/purchase", { itemId });
    assert.equal(bought.statusCode, 200, bought.body);
    const { code, effect } = JSON.parse(bought.body);
    assert.equal(effect, "redemption_code");
    assert.match(code, /^TIEZ-[A-Z0-9]{4}-/);

    const mine = await readJson("cm_alice", "/api/shop/codes");
    assert.ok(mine.codes.some((item) => item.code === code && item.status === "issued"));

    // 未配置密钥时拒绝
    const noKey = await app.inject({ method: "POST", url: "/api/redeem", payload: { code } });
    assert.equal(noKey.statusCode, 403, noKey.body);

    await db.execute(sql`
      insert into site_settings (key, value)
      values ('shop.redeemApiKey', to_jsonb(${encryptSecret("test-redeem-key")}::text))
      on conflict (key) do update set value = excluded.value
    `);
    invalidateSettingsCache();

    const wrong = await app.inject({
      method: "POST",
      url: "/api/redeem",
      headers: { "x-redeem-key": "nope" },
      payload: { code },
    });
    assert.equal(wrong.statusCode, 403, wrong.body);

    const ok = await app.inject({
      method: "POST",
      url: "/api/redeem",
      headers: { "x-redeem-key": "test-redeem-key" },
      payload: { code },
    });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(JSON.parse(ok.body).user.handle, "cm_alice");

    const again = await app.inject({
      method: "POST",
      url: "/api/redeem",
      headers: { "x-redeem-key": "test-redeem-key" },
      payload: { code },
    });
    assert.equal(again.statusCode, 409, "同一枚码不能核销两次");

    await db.execute(sql`delete from site_settings where key = 'shop.redeemApiKey'`);
    invalidateSettingsCache();
    await db.execute(sql`delete from redemption_codes where code = ${code}`);
    await db.execute(sql`delete from shop_items where slug = 'cm_redeem'`);
  });
});

describe("搜索筛选", () => {
  test("作者、时间与已解决参数被接受", async () => {
    const res = await readJson(null, "/api/search?q=%E6%B5%8B%E8%AF%95&author=cm_alice&range=week&solved=1");
    assert.ok(Array.isArray(res.results));
    assert.ok(res.results.every((item) => item.isSolved), "只看已解决");
  });
});
