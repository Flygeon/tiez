import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { SESSION_COOKIE } from "../apps/api/src/lib/session.ts";
import { buildServer } from "../apps/api/src/server.ts";

// 私信与屏蔽的端到端测试。
//
// 要证明三件事：消息只在对端之间可见；打开对话即已读；屏蔽是双向的。
// 账号用 dm_ 前缀，after 里按前缀清干净。

const PASSWORD = "test-password-12345";
const accounts = [
  { handle: "dm_a", displayName: "DM 甲" },
  { handle: "dm_b", displayName: "DM 乙" },
  { handle: "dm_c", displayName: "DM 丙" },
];

let app;
const clients = new Map();

function readCookies(response) {
  const raw = response.headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const jar = new Map();
  for (const entry of list) {
    const [pair] = entry.split(";");
    const index = pair.indexOf("=");
    if (index > 0) jar.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
  }
  return jar;
}

function cookieHeader(jar) {
  return [...jar.entries()].map(([name, value]) => name + "=" + value).join("; ");
}

async function login(handle) {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { identifier: handle, password: PASSWORD },
  });
  assert.equal(res.statusCode, 200, handle + " 登录失败：" + res.body);
  const jar = readCookies(res);
  assert.ok(jar.has(SESSION_COOKIE), handle + " 没有拿到会话 cookie");
  const csrf = await app.inject({
    method: "GET",
    url: "/api/csrf-token",
    headers: { cookie: cookieHeader(jar) },
  });
  assert.equal(csrf.statusCode, 200, "取 CSRF 失败：" + csrf.body);
  for (const [name, value] of readCookies(csrf)) jar.set(name, value);
  return { jar, token: JSON.parse(csrf.body).token };
}

async function write(handle, method, url, payload) {
  const { jar, token } = clients.get(handle);
  return app.inject({
    method,
    url,
    payload,
    headers: { cookie: cookieHeader(jar), "x-csrf-token": token },
  });
}

async function read(handle, url) {
  const { jar } = clients.get(handle);
  return app.inject({ method: "GET", url, headers: { cookie: cookieHeader(jar) } });
}

async function cleanup() {
  const owned = "(select id from users where left(handle, 3) = 'dm_')";
  await db.execute(sql.raw("delete from direct_messages where sender_id in " + owned + " or recipient_id in " + owned));
  await db.execute(sql.raw("delete from user_blocks where blocker_id in " + owned + " or blocked_id in " + owned));
  await db.execute(
    sql.raw(
      "update users set status = 'deleted', " +
        "handle = 'gone_' || substr(id::text, 1, 16), " +
        "display_name = 'gone_' || substr(id::text, 1, 16), " +
        "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
        "where left(handle, 3) = 'dm_'",
    ),
  );
}

before(async () => {
  assert.equal(await pingDb(), true, "数据库连不上");
  app = await buildServer();
  await app.ready();
  await cleanup();

  const passwordHash = await hashPassword(PASSWORD);
  for (const account of accounts) {
    await db.insert(users).values({
      handle: account.handle,
      email: account.handle + "@test.invalid",
      displayName: account.displayName,
      passwordHash,
      role: "member",
      trustLevel: 1,
      status: "active",
    });
  }
  for (const account of accounts) {
    clients.set(account.handle, await login(account.handle));
  }
});

after(async () => {
  await app.close();
  await cleanup();
  await closeDb();
});

describe("私信", () => {
  test("未登录看不到会话列表", async () => {
    const res = await app.inject({ method: "GET", url: "/api/messages/conversations" });
    assert.equal(res.statusCode, 401, res.body);
  });

  test("发一条私信：对方会话列表出现，未读数 +1", async () => {
    const sent = await write("dm_a", "POST", "/api/messages/dm_b", { body: "你好，乙" });
    assert.equal(sent.statusCode, 201, sent.body);
    assert.ok(JSON.parse(sent.body).id);

    const list = await read("dm_b", "/api/messages/conversations");
    assert.equal(list.statusCode, 200, list.body);
    const payload = JSON.parse(list.body);
    assert.equal(payload.conversations.length, 1);
    assert.equal(payload.conversations[0].peer.handle, "dm_a");
    assert.equal(payload.conversations[0].lastMessage.body, "你好，乙");
    assert.equal(payload.conversations[0].lastMessage.mine, false);
    assert.equal(payload.conversations[0].unread, 1);

    const unread = await read("dm_b", "/api/messages/unread");
    assert.equal(JSON.parse(unread.body).unread, 1);
  });

  test("打开对话就标记已读，历史按时间正序", async () => {
    await write("dm_a", "POST", "/api/messages/dm_b", { body: "第二条" });
    const opened = await read("dm_b", "/api/messages/dm_a");
    assert.equal(opened.statusCode, 200, opened.body);
    const payload = JSON.parse(opened.body);
    assert.equal(payload.peer.handle, "dm_a");
    assert.deepEqual(
      payload.messages.map((item) => item.body),
      ["你好，乙", "第二条"],
    );
    assert.equal(payload.messages[0].mine, false);
    assert.equal(payload.canSend, true);

    const unread = await read("dm_b", "/api/messages/unread");
    assert.equal(JSON.parse(unread.body).unread, 0);

    // 对方视角：自己发的那两条是 mine。
    const mine = await read("dm_a", "/api/messages/dm_b");
    assert.equal(JSON.parse(mine.body).messages[0].mine, true);
  });

  test("不能给自己发，空正文与超长正文都被拒", async () => {
    const self = await write("dm_a", "POST", "/api/messages/dm_a", { body: "自言自语" });
    assert.equal(self.statusCode, 422, self.body);
    assert.match(JSON.parse(self.body).error.message, /自己/);

    const empty = await write("dm_a", "POST", "/api/messages/dm_b", { body: "   " });
    assert.equal(empty.statusCode, 422, empty.body);

    const long = await write("dm_a", "POST", "/api/messages/dm_b", { body: "字".repeat(2001) });
    assert.equal(long.statusCode, 422, long.body);
  });

  test("给不存在的人发是 404", async () => {
    const res = await write("dm_a", "POST", "/api/messages/nobody_here", { body: "在吗" });
    assert.equal(res.statusCode, 404, res.body);
  });

  test("别人的对话看不到：丙的收件箱仍然是空的", async () => {
    const list = await read("dm_c", "/api/messages/conversations");
    assert.equal(JSON.parse(list.body).conversations.length, 0);
  });
});

describe("屏蔽", () => {
  test("屏蔽之后双向都发不出去", async () => {
    const blocked = await write("dm_b", "PUT", "/api/blocks/dm_a");
    assert.equal(blocked.statusCode, 200, blocked.body);
    assert.deepEqual(JSON.parse(blocked.body), { blocked: true });

    const fromA = await write("dm_a", "POST", "/api/messages/dm_b", { body: "还在吗" });
    assert.equal(fromA.statusCode, 403, fromA.body);
    assert.match(JSON.parse(fromA.body).error.message, /无法发送私信/);

    const fromB = await write("dm_b", "POST", "/api/messages/dm_a", { body: "我不发了" });
    assert.equal(fromB.statusCode, 403, fromB.body);

    // 历史仍然读得到，只是 canSend 变 false。
    const opened = await read("dm_a", "/api/messages/dm_b");
    assert.equal(opened.statusCode, 200, opened.body);
    assert.equal(JSON.parse(opened.body).canSend, false);
  });

  test("屏蔽列表里有对方，取消后恢复发送", async () => {
    const list = await read("dm_b", "/api/blocks");
    assert.equal(list.statusCode, 200, list.body);
    assert.deepEqual(
      JSON.parse(list.body).blocks.map((item) => item.handle),
      ["dm_a"],
    );

    const removed = await write("dm_b", "DELETE", "/api/blocks/dm_a");
    assert.equal(removed.statusCode, 200, removed.body);
    assert.deepEqual(JSON.parse(removed.body), { blocked: false });

    const sent = await write("dm_a", "POST", "/api/messages/dm_b", { body: "解除了" });
    assert.equal(sent.statusCode, 201, sent.body);
  });

  test("不能屏蔽自己；重复屏蔽是幂等的", async () => {
    const self = await write("dm_a", "PUT", "/api/blocks/dm_a");
    assert.equal(self.statusCode, 422, self.body);

    const first = await write("dm_a", "PUT", "/api/blocks/dm_c");
    const second = await write("dm_a", "PUT", "/api/blocks/dm_c");
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(second.statusCode, 200, second.body);

    const list = await read("dm_a", "/api/blocks");
    assert.equal(JSON.parse(list.body).blocks.length, 1);

    await write("dm_a", "DELETE", "/api/blocks/dm_c");
  });
});