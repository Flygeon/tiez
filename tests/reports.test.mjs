import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { SESSION_COOKIE } from "../apps/api/src/lib/session.ts";
import { buildServer } from "../apps/api/src/server.ts";

/**
 * 举报链路的集成测试。
 *
 * **为什么要它**：举报是普通用户唯一能主动触发的治理动作，而它有三个容易写错的点 ——
 * 理由词表（自由文本会让队列无法统计）、自举报（噪音）、重复举报（唯一索引撞成 500）。
 * 三条都不会抛到用户看得懂的地方，所以各写一个用例。
 *
 * **为什么处置也在这里测**：举报的终点是「维护者处理完、举报人收到回告」。
 * 只测「能提交」等于只测了前半段，而回告是这条链路存在的理由。
 */

const PASSWORD = "test-password-12345";

const accounts = [
  { handle: "r_author", role: "member", trust: 0 },
  { handle: "r_reporter", role: "member", trust: 0 },
  { handle: "r_mod", role: "moderator", trust: 3 },
  { handle: "r_admin", role: "admin", trust: 3 },
];

let app;
let boardId;
let threadId;
let authorPostId;
const clients = new Map();

async function login(handle) {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { identifier: handle, password: PASSWORD },
  });
  assert.equal(res.statusCode, 200, handle + " 登录失败：" + res.body);
  const jar = {};
  for (const cookie of res.cookies) jar[cookie.name] = cookie.value;
  assert.ok(jar[SESSION_COOKIE], handle + " 没有拿到会话 cookie");

  const tokenRes = await app.inject({ method: "GET", url: "/api/csrf-token", cookies: jar });
  assert.equal(tokenRes.statusCode, 200, "取 CSRF 令牌失败");
  for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
  const client = { jar, token: JSON.parse(tokenRes.body).token };
  clients.set(handle, client);
  return client;
}

function clientOf(handle) {
  const client = clients.get(handle);
  assert.ok(client, "没有 " + handle + " 的会话");
  return client;
}

async function write(handle, method, url, payload) {
  const client = clientOf(handle);
  return app.inject({
    method,
    url,
    cookies: client.jar,
    headers: { "x-csrf-token": client.token },
    ...(payload === undefined ? {} : { payload }),
  });
}

async function read(handle, url) {
  return app.inject({ method: "GET", url, cookies: clientOf(handle).jar });
}

/** 匿名写请求：不带 cookie，只带 body。用来确认 CSRF 栅栏挡在最前面。 */
async function anonymousWrite(method, url, payload) {
  return app.inject({ method, url, payload });
}

async function notifyCount(userId) {
  const rows = await db.execute(
    sql.raw("select count(*)::int as n from notifications where user_id = '" + userId + "'"),
  );
  return rows.rows[0].n;
}

async function cleanup() {
  const uid = "(select id from users where handle like 'r\_%')";
  await db.execute(sql.raw("delete from reports where reporter_id in " + uid));
  await db.execute(sql.raw("delete from notifications where user_id in " + uid));
  await db.execute(sql.raw("delete from reactions where user_id in " + uid));
  await db.execute(sql.raw("delete from subscriptions where user_id in " + uid));
  await db.execute(sql.raw("delete from posts where author_id in " + uid));
  await db.execute(sql.raw("delete from threads where author_id in " + uid));
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(
    sql.raw(
      "update users set status = 'deleted', handle = 'gone_' || substr(id::text, 1, 16), " +
        "display_name = 'gone_' || substr(id::text, 1, 16), " +
        "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
        "where handle like 'r\_%'",
    ),
  );
}

describe("举报链路", () => {
  before(async () => {
    await pingDb();
    app = await buildServer();
    await app.ready();
    await cleanup();

    for (const account of accounts) {
      await db.insert(users).values({
        handle: account.handle,
        displayName: account.handle,
        email: account.handle + "@test.invalid",
        passwordHash: await hashPassword(PASSWORD),
        role: account.role,
        trustLevel: account.trust,
      });
    }

    const boardRows = await db.select({ id: boards.id }).from(boards).limit(1);
    boardId = boardRows[0].id;

    await login("r_author");
    await login("r_reporter");
    await login("r_mod");
    await login("r_admin");

    const created = await write("r_author", "POST", "/api/threads", {
      boardId,
      title: "举报测试主题",
      bodyHtml: "这是首楼正文，用来当被举报的目标。",
      tags: [],
    });
    assert.equal(created.statusCode, 201, "建主题失败：" + created.body);
    // 建主题的响应是 { threadId, postId, floor } —— 首楼 id 已经给了，
    // 不需要再 GET 一次详情。
    const body = JSON.parse(created.body);
    threadId = body.threadId;
    authorPostId = body.postId;
  });

  after(async () => {
    await app.close();
    await closeDb();
  });

  test("匿名提交举报被 CSRF 栅栏拦下（403）", async () => {
    const res = await anonymousWrite("POST", "/api/reports", { postId: authorPostId, reason: "垃圾广告" });
    assert.equal(res.statusCode, 403, res.body);
  });

  test("举报理由必须在词表里", async () => {
    const res = await write("r_reporter", "POST", "/api/reports", {
      postId: authorPostId,
      reason: "看他不顺眼",
    });
    assert.equal(res.statusCode, 422, res.body);
    assert.match(res.body, /举报理由/);
  });

  test("不能举报自己的楼层", async () => {
    const res = await write("r_author", "POST", "/api/reports", {
      postId: authorPostId,
      reason: "垃圾广告",
    });
    assert.equal(res.statusCode, 422, res.body);
    assert.match(res.body, /自己的/);
  });

  test("举报不存在的楼层返回 404", async () => {
    const res = await write("r_reporter", "POST", "/api/reports", {
      postId: "00000000-0000-0000-0000-000000000000",
      reason: "垃圾广告",
    });
    assert.equal(res.statusCode, 404, res.body);
  });

  test("举报别人的楼层成功，并出现在队列里", async () => {
    const res = await write("r_reporter", "POST", "/api/reports", {
      postId: authorPostId,
      reason: "垃圾广告",
      detail: "这一段是纯广告",
    });
    assert.equal(res.statusCode, 201, res.body);
    assert.ok(JSON.parse(res.body).id);

    const queue = await read("r_mod", "/api/moderation/reports?status=open");
    assert.equal(queue.statusCode, 200, queue.body);
    const reports = JSON.parse(queue.body).reports;
    const mine = reports.filter((item) => item.reason === "垃圾广告");
    assert.equal(mine.length, 1, "队列里应该正好一条本次举报");
    assert.equal(mine[0].post.id, authorPostId);
    assert.equal(mine[0].reporter.handle, "r_reporter");
  });

  test("同一目标重复举报返回 409 而不是 500", async () => {
    const res = await write("r_reporter", "POST", "/api/reports", {
      postId: authorPostId,
      reason: "辱骂攻击",
    });
    assert.equal(res.statusCode, 409, res.body);
    assert.match(res.body, /举报过/);
  });

  test("普通成员读不了举报队列", async () => {
    const res = await read("r_reporter", "/api/moderation/reports?status=open");
    assert.equal(res.statusCode, 403, res.body);
  });

  test("维护者处置后举报人收到回告，且同一条不能处置两次", async () => {
    const queue = await read("r_mod", "/api/moderation/reports?status=open");
    const reports = JSON.parse(queue.body).reports.filter((item) => item.reason === "垃圾广告");
    assert.equal(reports.length, 1);
    const reportId = reports[0].id;

    const reporterRows = await db.execute(
      sql.raw("select id from users where handle = 'r_reporter'"),
    );
    const reporterId = reporterRows.rows[0].id;
    const before = await notifyCount(reporterId);

    const resolved = await write("r_mod", "POST", "/api/moderation/reports/" + reportId + "/resolve", {
      status: "accepted",
      resolution: "已隐藏该楼层",
    });
    assert.equal(resolved.statusCode, 204, resolved.body);

    const after = await notifyCount(reporterId);
    assert.equal(after, before + 1, "处置后应当给举报人发一条通知");

    const again = await write("r_mod", "POST", "/api/moderation/reports/" + reportId + "/resolve", {
      status: "rejected",
    });
    assert.equal(again.statusCode, 422, again.body);
    assert.match(again.body, /处理过/);
  });

  test("也可以直接举报整条主题", async () => {
    const res = await write("r_reporter", "POST", "/api/reports", {
      threadId,
      reason: "离题内容",
    });
    assert.equal(res.statusCode, 201, res.body);
  });
});
