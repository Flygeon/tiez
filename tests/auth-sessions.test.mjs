import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { sessions, users } from "../apps/api/src/db/schema.ts";
import { createSession, SESSION_COOKIE } from "../apps/api/src/lib/session.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";

/**
 * 登录设备（设置页「登录设备」卡片）的集成测试。
 *
 * **为什么要它**：这一页给用户的是「踢掉一条会话」的能力，而它失效的方向是静默的 ——
 * 判错了人不会报错，只会把某个陌生设备一直留在列表里，或者反过来把用户自己踢下线。
 * 所以两个方向各测一次：能踢自己的、不能踢别人的。
 *
 * **为什么不用登录来造会话**：登录限流是 5 次/分钟，本文件要好几条会话，
 * 一登录就会把后面的用例推到 429。会话本来就可以直接建（createSession），
 * 走的也是登录之后用的同一行数据。
 */

const PASSWORD = "test-password-12345";

const accounts = [
  { handle: "x_owner", id: "" },
  { handle: "x_stranger", id: "" },
];

let app;
/** 两条属于 x_owner 的会话：a 是「当前这条」，b 是「另一台设备」。 */
let clientA;
let clientB;
let clientOther;

/** 建一条会话并取到它的 cookie 与 CSRF 令牌 —— 等价于登录之后的浏览器状态。 */
async function makeClient(userId, userAgent) {
  const session = await createSession(userId, { userAgent, ipAddress: "127.0.0.1" });
  const jar = { [SESSION_COOKIE]: session.id };
  const tokenRes = await app.inject({ method: "GET", url: "/api/csrf-token", cookies: jar });
  assert.equal(tokenRes.statusCode, 200, "取 CSRF 令牌失败：" + tokenRes.body);
  for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
  return { sessionId: session.id, jar, token: JSON.parse(tokenRes.body).token };
}

async function read(client, url) {
  return app.inject({
    method: "GET",
    url,
    ...(client ? { cookies: client.jar } : {}),
  });
}

async function remove(client, url) {
  return app.inject({
    method: "DELETE",
    url,
    cookies: client.jar,
    headers: { "x-csrf-token": client.token },
  });
}

async function listSessions(client) {
  const res = await read(client, "/api/auth/sessions");
  assert.equal(res.statusCode, 200, "读会话列表失败：" + res.body);
  return JSON.parse(res.body).sessions;
}

async function cleanup() {
  const uid = "(select id from users where left(handle, 2) = 'x_')";
  await db.execute(sql.raw("delete from sessions where user_id in " + uid));
  // 软删除并腾出 handle / email 唯一键；displayName 一起改，免得被按名字搜到。
  // 新名字取 id 前 16 位：handle 是 varchar(32)，整段 uuid 拼上去会报 22001。
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where left(handle, 2) = 'x_'"
  ));
}

before(async () => {
  assert.ok(await pingDb(), "测试需要数据库；请先 npm run db:migrate");

  app = await buildServer();
  await app.ready();
  await cleanup();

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
      })
      .returning({ id: users.id });
    account.id = rows[0].id;
  }

  clientA = await makeClient(accounts[0].id, "device-A");
  clientB = await makeClient(accounts[0].id, "device-B");
  clientOther = await makeClient(accounts[1].id, "device-other");
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("列出登录设备", () => {
  test("未登录 401", async () => {
    const res = await read(null, "/api/auth/sessions");
    assert.equal(res.statusCode, 401);
  });

  test("只列自己的会话，且一条是当前这条", async () => {
    const rows = await listSessions(clientA);
    assert.equal(rows.length, 2, "应有两条会话，实际：" + rows.length);

    const currents = rows.filter((row) => row.current);
    assert.equal(currents.length, 1, "有且只有一条是当前会话");
    assert.equal(currents[0].id, clientA.sessionId, "当前会话应是自己带的那个 id");

    // 设备信息要能看出「这是不是我」：UA 原样留着，不做解析。
    const deviceA = rows.find((row) => row.id === clientA.sessionId);
    const deviceB = rows.find((row) => row.id === clientB.sessionId);
    assert.equal(deviceA.userAgent, "device-A");
    assert.equal(deviceB.userAgent, "device-B");
    assert.ok(deviceB.createdAt, "要带创建时间");
    assert.ok(Date.parse(deviceB.expiresAt) > Date.now(), "过期时间应在未来");

    assert.ok(!rows.some((row) => row.id === clientOther.sessionId), "不该看到别人的会话");
  });

  test("已过期的会话不列出来", async () => {
    await db.insert(sessions).values({
      id: "x-expired-session",
      userId: accounts[0].id,
      expiresAt: new Date(Date.now() - 1000),
      userAgent: "device-expired",
    });

    const rows = await listSessions(clientA);
    // 过期行留在库里是正常的（等着被清理），但列表不该显示 ——
    // 显示出来，用户就会在一个已经失效的设备上点「退出」。
    assert.ok(!rows.some((row) => row.id === "x-expired-session"), "过期会话不该出现");
    assert.equal(rows.length, 2, "加上过期行之后仍应只有两条");

    // 这行是测试自己造的残留：留着它，「退出其它所有设备」会把这条过期行也算进
    // revokedSessions（删除只看 user_id 与「不是当前这条」，不看是否已过期）。
    await db.execute(sql.raw("delete from sessions where id = 'x-expired-session'"));
  });
});

describe("退出设备", () => {
  test("踢不了别人的会话：404 且对方仍然在线", async () => {
    const res = await remove(clientA, "/api/auth/sessions/" + clientOther.sessionId);
    assert.equal(res.statusCode, 404, "跨用户踢线应报不存在：" + res.body);

    // 「猜不到 id」不是防线：删除条件里必须带 user_id，这里验证它真的带了。
    const still = await read(clientOther, "/api/auth/me");
    assert.equal(still.statusCode, 200);
    assert.ok(JSON.parse(still.body).user, "别人的会话不该被踢掉");
  });

  test("踢掉另一台设备，自己仍然在线", async () => {
    const res = await remove(clientA, "/api/auth/sessions/" + clientB.sessionId);
    assert.equal(res.statusCode, 200, "踢线失败：" + res.body);
    assert.equal(JSON.parse(res.body).current, false, "踢的不是当前这条");

    const kicked = await read(clientB, "/api/auth/me");
    // /api/auth/me 不会用 401 表示未登录：它返回 200 + user:null，前端因此不必写 try/catch。
    assert.equal(JSON.parse(kicked.body).user, null, "被踢的会话应立即失效");

    const rows = await listSessions(clientA);
    assert.equal(rows.length, 1, "踢完只剩自己那条");
    assert.equal(rows[0].current, true);
  });

  test("踢掉当前这条：cookie 被清掉，下一次请求就是未登录", async () => {
    const res = await remove(clientA, "/api/auth/sessions/" + clientA.sessionId);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(JSON.parse(res.body).current, true, "踢的就是当前这条");

    const cleared = res.cookies.find((cookie) => cookie.name === SESSION_COOKIE);
    assert.ok(cleared, "应顺手清掉会话 cookie");
    assert.equal(cleared.value, "", "清 cookie 就是把它置空");

    const after = await read(clientA, "/api/auth/me");
    assert.equal(JSON.parse(after.body).user, null, "会话已删，带着旧 cookie 也应是未登录");
  });

  test("退出其它所有设备", async () => {
    const first = await makeClient(accounts[0].id, "device-C");
    const second = await makeClient(accounts[0].id, "device-D");

    const res = await remove(first, "/api/auth/sessions");
    assert.equal(res.statusCode, 200, "批量踢线失败：" + res.body);
    assert.equal(JSON.parse(res.body).revokedSessions, 1, "只该踢掉另一条那条");

    const kicked = await read(second, "/api/auth/me");
    assert.equal(JSON.parse(kicked.body).user, null, "其它设备应全部失效");

    const rows = await listSessions(first);
    assert.equal(rows.length, 1, "只剩当前这条");
    assert.equal(rows[0].current, true);
  });
});
