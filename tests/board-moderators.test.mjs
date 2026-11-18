import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { SESSION_COOKIE } from "../apps/api/src/lib/session.ts";
import { buildServer } from "../apps/api/src/server.ts";

// 板块版主（board_moderators）的端到端测试。
//
// 要证明的事情只有一件：**给某个人一个板块，不等于给他整个站点**。
// 所以每个「能做」的用例都配一条「在另一个板块做同样的事会 403」。
//
// 账号用 bm_ 前缀，板块用 bm_alpha / bm_beta，after 里全部清掉。

const PASSWORD = "test-password-12345";
const BODY = "这是一段用于验证板块版主权限的正文内容，长度足够通过服务端的正文长度校验。";

const accounts = [
  { handle: "bm_admin", displayName: "BM 管理员", role: "admin", trustLevel: 3 },
  { handle: "bm_mod", displayName: "BM 板块版主", role: "member", trustLevel: 1 },
  { handle: "bm_author", displayName: "BM 作者", role: "member", trustLevel: 1 },
  { handle: "bm_full", displayName: "BM 全站维护者", role: "moderator", trustLevel: 3 },
];

let app;
let alphaBoardId;
let betaBoardId;
let alphaThreadId;
let betaThreadId;
let alphaPostId;
let betaPostId;
const clients = new Map();
const userIds = new Map();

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
  assert.ok(jar.has(SESSION_COOKIE), handle + " 登录响应没有下发会话 cookie");

  const csrf = await app.inject({
    method: "GET",
    url: "/api/csrf-token",
    headers: { cookie: cookieHeader(jar) },
  });
  assert.equal(csrf.statusCode, 200, "取 CSRF 令牌失败：" + csrf.body);
  for (const [name, value] of readCookies(csrf)) jar.set(name, value);

  return { jar, token: JSON.parse(csrf.body).token };
}

function clientFor(handle) {
  const client = clients.get(handle);
  assert.ok(client, "账号 " + handle + " 尚未登录");
  return client;
}

async function write(handle, method, url, payload) {
  const { jar, token } = clientFor(handle);
  return app.inject({
    method,
    url,
    payload,
    headers: { cookie: cookieHeader(jar), "x-csrf-token": token },
  });
}

async function read(handle, url) {
  const { jar } = clientFor(handle);
  return app.inject({ method: "GET", url, headers: { cookie: cookieHeader(jar) } });
}

async function rows(query) {
  const result = await db.execute(sql.raw(query));
  return result.rows;
}

async function createThread(handle, boardId, title) {
  const res = await write(handle, "POST", "/api/threads", {
    boardId,
    title,
    bodyHtml: "<p>" + BODY + "</p>",
    tags: [],
  });
  assert.equal(res.statusCode, 201, "建主题失败：" + res.body);
  const payload = JSON.parse(res.body);
  return { threadId: payload.threadId, postId: payload.postId };
}

async function createReply(handle, threadId) {
  const res = await write(handle, "POST", "/api/threads/" + threadId + "/posts", {
    bodyHtml: "<p>" + BODY + "</p>",
  });
  assert.equal(res.statusCode, 201, "回复失败：" + res.body);
  return JSON.parse(res.body).postId ?? JSON.parse(res.body).id;
}

async function setModerators(boardId, userIdsList, handle = "bm_admin") {
  return write(handle, "PUT", "/api/admin/boards/" + boardId + "/moderators", {
    userIds: userIdsList,
  });
}

async function cleanup() {
  const owned = "(select id from users where left(handle, 3) = 'bm_')";
  await db.execute(sql.raw("delete from board_moderators where user_id in " + owned));
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + owned));
  await db.execute(sql.raw("delete from notifications where user_id in " + owned));
  await db.execute(sql.raw("delete from reactions where user_id in " + owned));
  await db.execute(sql.raw("delete from subscriptions where user_id in " + owned));
  await db.execute(sql.raw("delete from reports where reporter_id in " + owned));
  await db.execute(sql.raw("delete from posts where author_id in " + owned));
  await db.execute(sql.raw("delete from threads where author_id in " + owned));
  await db.execute(sql.raw("delete from boards where slug in ('bm_alpha', 'bm_beta')"));
  await db.execute(
    sql.raw(
      "update users set status = 'deleted', " +
        "handle = 'gone_' || substr(id::text, 1, 16), " +
        "display_name = 'gone_' || substr(id::text, 1, 16), " +
        "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
        "where left(handle, 3) = 'bm_'",
    ),
  );
}

before(async () => {
  assert.equal(await pingDb(), true, "数据库连不上");
  app = await buildServer();
  await app.ready();

  await cleanup();

  const alpha = await db
    .insert(boards)
    .values({ slug: "bm_alpha", name: "BM 甲板块", position: 900 })
    .returning({ id: boards.id });
  alphaBoardId = alpha[0].id;
  const beta = await db
    .insert(boards)
    .values({ slug: "bm_beta", name: "BM 乙板块", position: 901 })
    .returning({ id: boards.id });
  betaBoardId = beta[0].id;

  const passwordHash = await hashPassword(PASSWORD);
  for (const account of accounts) {
    const inserted = await db
      .insert(users)
      .values({
        handle: account.handle,
        email: account.handle + "@test.invalid",
        displayName: account.displayName,
        passwordHash,
        role: account.role,
        trustLevel: account.trustLevel,
        status: "active",
      })
      .returning({ id: users.id });
    userIds.set(account.handle, inserted[0].id);
  }

  for (const account of accounts) {
    clients.set(account.handle, await login(account.handle));
  }

  const alphaThread = await createThread("bm_author", alphaBoardId, "板块版主测试主题甲");
  alphaThreadId = alphaThread.threadId;
  alphaPostId = await createReply("bm_author", alphaThreadId);

  const betaThread = await createThread("bm_author", betaBoardId, "板块版主测试主题乙");
  betaThreadId = betaThread.threadId;
  betaPostId = await createReply("bm_author", betaThreadId);
});

after(async () => {
  await app.close();
  await cleanup();
  await closeDb();
});

describe("板块版主的指定", () => {
  test("未登录 401，普通成员 403", async () => {
    const anon = await app.inject({
      method: "GET",
      url: "/api/admin/boards/" + alphaBoardId + "/moderators",
    });
    assert.equal(anon.statusCode, 401, anon.body);

    const denied = await read("bm_author", "/api/admin/boards/" + alphaBoardId + "/moderators");
    assert.equal(denied.statusCode, 403, denied.body);

    const writeDenied = await setModerators(
      alphaBoardId,
      [userIds.get("bm_author")],
      "bm_author",
    );
    assert.equal(writeDenied.statusCode, 403, writeDenied.body);
  });

  test("管理员能看到空名单与候选成员，指定后落库并写审计", async () => {
    const before = await read("bm_admin", "/api/admin/boards/" + alphaBoardId + "/moderators");
    assert.equal(before.statusCode, 200, before.body);
    const beforePayload = JSON.parse(before.body);
    assert.deepEqual(beforePayload.moderators, []);
    assert.ok(
      beforePayload.candidates.some((item) => item.handle === "bm_mod"),
      "候选里应该有还没被指定的成员",
    );

    const res = await setModerators(alphaBoardId, [userIds.get("bm_mod")]);
    assert.equal(res.statusCode, 200, res.body);
    const payload = JSON.parse(res.body);
    assert.equal(payload.moderators.length, 1);
    assert.equal(payload.moderators[0].handle, "bm_mod");

    const stored = await rows(
      "select user_id from board_moderators where board_id = '" + alphaBoardId + "'",
    );
    assert.equal(stored.length, 1);

    const audit = await rows(
      "select action from audit_logs where action = 'board.moderators' " +
        "and target_id = '" + alphaBoardId + "'",
    );
    assert.ok(audit.length >= 1, "指定版主应写一条 board.moderators 审计");
  });

  test("已注销的账号不能被指定为版主", async () => {
    const ghost = await db
      .insert(users)
      .values({
        handle: "bm_ghost",
        email: "bm_ghost@test.invalid",
        displayName: "BM 幽灵",
        passwordHash: "x",
        role: "member",
        status: "deleted",
      })
      .returning({ id: users.id });

    const res = await setModerators(alphaBoardId, [ghost[0].id]);
    assert.equal(res.statusCode, 422, res.body);
    assert.match(JSON.parse(res.body).error.message, /注销/);

    // 名单没被这次失败改坏。
    const current = await read("bm_admin", "/api/admin/boards/" + alphaBoardId + "/moderators");
    assert.equal(JSON.parse(current.body).moderators.length, 1);
  });
});

describe("板块版主能做什么", () => {
  test("锁自己板块的主题成功，锁别的板块 403", async () => {
    const mine = await write("bm_mod", "PUT", "/api/threads/" + alphaThreadId + "/status", {
      locked: true,
    });
    assert.equal(mine.statusCode, 200, mine.body);
    assert.equal(JSON.parse(mine.body).status, "locked");

    const other = await write("bm_mod", "PUT", "/api/threads/" + betaThreadId + "/status", {
      locked: true,
    });
    assert.equal(other.statusCode, 403, other.body);
  });

  test("主题详情里的 canModerate 按板块算", async () => {
    const mine = await read("bm_mod", "/api/threads/" + alphaThreadId);
    assert.equal(mine.statusCode, 200, mine.body);
    assert.equal(JSON.parse(mine.body).canModerate, true);

    const other = await read("bm_mod", "/api/threads/" + betaThreadId);
    assert.equal(other.statusCode, 200, other.body);
    assert.equal(JSON.parse(other.body).canModerate, false);

    const outsider = await read("bm_author", "/api/threads/" + alphaThreadId);
    assert.equal(JSON.parse(outsider.body).canModerate, false);
  });

  test("藏自己板块的楼层成功，藏别的板块 403", async () => {
    const mine = await write("bm_mod", "PUT", "/api/moderation/posts/" + alphaPostId + "/visibility", {
      state: "hidden",
    });
    assert.equal(mine.statusCode, 204, mine.body);

    const other = await write("bm_mod", "PUT", "/api/moderation/posts/" + betaPostId + "/visibility", {
      state: "hidden",
    });
    assert.equal(other.statusCode, 403, other.body);
  });

  test("能改别人在自板块里的主题标题，并写 thread.update 审计", async () => {
    const res = await write("bm_mod", "PATCH", "/api/threads/" + alphaThreadId, {
      title: "板块版主改过的标题 alpha",
    });
    assert.equal(res.statusCode, 200, res.body);

    const audit = await rows(
      "select action from audit_logs where action = 'thread.update' " +
        "and target_id = '" + alphaThreadId + "'",
    );
    assert.ok(audit.length >= 1, "板块版主改别人的主题应写审计");

    const other = await write("bm_mod", "PATCH", "/api/threads/" + betaThreadId, {
      title: "板块版主不该改到这个标题",
    });
    assert.equal(other.statusCode, 403, other.body);
  });

  test("碰不到后台：成员管理仍然 403", async () => {
    const res = await read("bm_mod", "/api/admin/users");
    assert.equal(res.statusCode, 403, res.body);
  });
});

describe("撤销与全站维护者", () => {
  test("从名单里移除后立刻失去权限", async () => {
    const res = await setModerators(alphaBoardId, []);
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(JSON.parse(res.body).moderators, []);

    const denied = await write("bm_mod", "PATCH", "/api/threads/" + alphaThreadId, {
      title: "撤销之后不该还能改",
    });
    assert.equal(denied.statusCode, 403, denied.body);

    const detail = await read("bm_mod", "/api/threads/" + alphaThreadId);
    assert.equal(JSON.parse(detail.body).canModerate, false);
  });

  test("role = moderator 不需要名单也管全站", async () => {
    const res = await write("bm_full", "PUT", "/api/threads/" + betaThreadId + "/status", {
      locked: true,
    });
    assert.equal(res.statusCode, 200, res.body);

    const rowsFull = await rows(
      "select 1 from board_moderators where user_id = '" + userIds.get("bm_full") + "'",
    );
    assert.equal(rowsFull.length, 0, "全站维护者不应该需要 board_moderators 行");
  });
});