import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { buildServer } from "../apps/api/src/server.ts";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boardModerators, boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { createSession } from "../apps/api/src/lib/session.ts";

/**
 * 主题软删除（P-07）。
 *
 * 要证明的不是「接口返回 204」，而是删除之后它真的从所有出口消失：
 * 详情、列表、搜索、feed，以及「还能不能往里回复」。
 * 另外两条边界：谁能删（作者 / 全站维护者 / 本板块版主），谁不能删。
 */

const PASSWORD = "test-password-12345";
const PREFIX = "td_";

let app;
let alphaId = "";
let betaId = "";
const ids = new Map();
const jars = new Map();
const csrfTokens = new Map();

function readCookies(response) {
  const raw = response.headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const jar = new Map();
  for (const entry of list) {
    const pair = entry.split(";")[0];
    const index = pair.indexOf("=");
    if (index > 0) jar.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
  }
  return jar;
}

/** 直接建会话：登录限流 5 次/分钟，四个账号走登录容易把自己推到 429。 */
async function open(handle) {
  const session = await createSession(ids.get(handle), { userAgent: "thread-delete-test", ipAddress: "127.0.0.1" });
  const csrf = await app.inject({
    method: "GET",
    url: "/api/csrf-token",
    headers: { cookie: `tiez_session=${session.id}` },
  });
  const jar = new Map([["tiez_session", session.id]]);
  for (const [name, value] of readCookies(csrf)) jar.set(name, value);
  jars.set(handle, [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
  csrfTokens.set(handle, JSON.parse(csrf.body).token);
}

function write(handle, method, url, payload) {
  return app.inject({
    method,
    url,
    headers: { cookie: jars.get(handle) ?? "", "x-csrf-token": csrfTokens.get(handle) ?? "" },
    ...(payload === undefined ? {} : { payload }),
  });
}

function read(handle, url) {
  return app.inject({ method: "GET", url, headers: handle ? { cookie: jars.get(handle) ?? "" } : {} });
}

async function insertUser(handle, role = "member") {
  const [row] = await db
    .insert(users)
    .values({
      handle,
      displayName: handle,
      email: `${handle}@test.local`,
      passwordHash: await hashPassword(PASSWORD),
      role,
    })
    .returning({ id: users.id });
  assert.ok(row);
  ids.set(handle, row.id);
  return row.id;
}

async function createThread(handle, boardId, title) {
  const response = await write(handle, "POST", "/api/threads", {
    boardId,
    title,
    bodyHtml: "<p>软删除测试正文，至少两个字符。</p>",
    tags: [],
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json();
}

async function auditCount(threadId) {
  const result = await db.execute(sql`select count(*)::int as n from audit_logs where action = ${"thread.delete"} and target_id = ${threadId}`);
  return Number(result.rows[0]?.n ?? 0);
}

async function cleanup() {
  await db.execute(sql`delete from threads where board_id in (select id from boards where slug like ${PREFIX + "%"})`);
  await db.execute(sql`delete from board_moderators where board_id in (select id from boards where slug like ${PREFIX + "%"})`);
  await db.execute(sql`delete from boards where slug like ${PREFIX + "%"}`);
  await db.execute(sql`update users set status = ${"deleted"}, handle = ${"gone_"} || substr(id::text, 1, 16), display_name = ${"gone_"} || substr(id::text, 1, 16), email = ${"gone_"} || substr(id::text, 1, 16) where handle like ${PREFIX + "%"}`);
}

before(async () => {
  await pingDb();
  await cleanup();
  app = await buildServer();

  const insertedBoards = await db
    .insert(boards)
    .values([
      { slug: `${PREFIX}alpha`, name: "软删除板块甲", description: "", position: 960 },
      { slug: `${PREFIX}beta`, name: "软删除板块乙", description: "", position: 961 },
    ])
    .returning({ id: boards.id, slug: boards.slug });
  alphaId = insertedBoards.find((row) => row.slug === `${PREFIX}alpha`)?.id ?? "";
  betaId = insertedBoards.find((row) => row.slug === `${PREFIX}beta`)?.id ?? "";
  assert.ok(alphaId);
  assert.ok(betaId);

  await insertUser("td_author");
  await insertUser("td_other");
  await insertUser("td_mod", "moderator");
  const boardModId = await insertUser("td_boardmod");
  await db.insert(boardModerators).values({ boardId: alphaId, userId: boardModId, addedBy: null }).onConflictDoNothing();

  for (const handle of ["td_author", "td_other", "td_mod", "td_boardmod"]) await open(handle);
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("主题软删除", () => {
  test("未登录删主题被 CSRF 栅栏挡住", async () => {
    const created = await createThread("td_author", alphaId, "匿名删不掉的主题");
    const response = await app.inject({ method: "DELETE", url: `/api/threads/${created.threadId}` });
    assert.equal(response.statusCode, 403, response.body);
  });

  test("别的成员删不掉，也读不到任何变化", async () => {
    const created = await createThread("td_author", alphaId, "别人删不掉的主题");
    const response = await write("td_other", "DELETE", `/api/threads/${created.threadId}`);
    assert.equal(response.statusCode, 403, response.body);
    assert.match(response.json().error.message, /作者或维护者/);

    const detail = await read(null, `/api/threads/${created.threadId}`);
    assert.equal(detail.statusCode, 200, detail.body);
  });

  test("板块版主删本板块主题，之后所有出口都看不到它", async () => {
    const created = await createThread("td_author", alphaId, "zebradeletealpha 会被删掉");

    const before = await read(null, "/api/search?q=zebradeletealpha");
    assert.equal(before.statusCode, 200, before.body);
    assert.equal(before.json().results.length, 1, before.body);

    const response = await write("td_boardmod", "DELETE", `/api/threads/${created.threadId}`);
    assert.equal(response.statusCode, 204, response.body);

    const detail = await read(null, `/api/threads/${created.threadId}`);
    assert.equal(detail.statusCode, 404, detail.body);

    const list = await read(null, `/api/threads?board=${PREFIX}alpha`);
    assert.equal(list.statusCode, 200, list.body);
    const titles = list.json().threads.map((thread) => thread.title);
    assert.ok(!titles.includes("zebradeletealpha 会被删掉"), list.body);

    const search = await read(null, "/api/search?q=zebradeletealpha");
    assert.equal(search.statusCode, 200, search.body);
    assert.equal(search.json().results.length, 0, search.body);

    const feed = await read(null, `/b/${PREFIX}alpha/feed.atom`);
    assert.equal(feed.statusCode, 200, feed.body);
    assert.ok(!feed.body.includes("zebradeletealpha"), feed.body);

    const reply = await write("td_author", "POST", `/api/threads/${created.threadId}/posts`, {
      bodyHtml: "<p>删除之后还能回复吗？</p>",
    });
    assert.equal(reply.statusCode, 404, reply.body);
  });

  test("全站维护者能删别的板块的主题，并留下审计", async () => {
    const created = await createThread("td_author", betaId, "维护者会删掉的主题");
    const response = await write("td_mod", "DELETE", `/api/threads/${created.threadId}`);
    assert.equal(response.statusCode, 204, response.body);
    assert.equal(await auditCount(created.threadId), 1);
  });

  test("板块版主越界删别的板块被拒绝", async () => {
    const created = await createThread("td_author", betaId, "越界的主题");
    const response = await write("td_boardmod", "DELETE", `/api/threads/${created.threadId}`);
    assert.equal(response.statusCode, 403, response.body);
    const detail = await read(null, `/api/threads/${created.threadId}`);
    assert.equal(detail.statusCode, 200, detail.body);
  });
});
