import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { buildServer } from "../apps/api/src/server.ts";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { createSession } from "../apps/api/src/lib/session.ts";

/**
 * GET /posts/:id 与「条目进全局检索」。
 *
 * 前者要证明两件事：公开可达、且隐藏楼层 / 已删主题下的楼层一律当作不存在。
 * 后者要证明条目挂在检索第一页，而草稿不会被搜到 —— 草稿箱敞开比搜不到更糟。
 */

const PASSWORD = "test-password-12345";
const PREFIX = "pd_";

let app;
let boardId = "";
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

async function open(handle) {
  const session = await createSession(ids.get(handle), { userAgent: "post-detail-test", ipAddress: "127.0.0.1" });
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

async function createThread(title) {
  const response = await write("pd_user", "POST", "/api/threads", {
    boardId,
    title,
    bodyHtml: "<p>首楼正文，至少两个字符。</p>",
    tags: [],
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json();
}

async function cleanup() {
  await db.execute(sql`delete from entries where slug like ${"pd-%"}`);
  await db.execute(sql`delete from threads where board_id in (select id from boards where slug like ${PREFIX + "%"})`);
  await db.execute(sql`delete from boards where slug like ${PREFIX + "%"}`);
  await db.execute(sql`update users set status = ${"deleted"}, handle = ${"gone_"} || substr(id::text, 1, 16), display_name = ${"gone_"} || substr(id::text, 1, 16), email = ${"gone_"} || substr(id::text, 1, 16) where handle like ${PREFIX + "%"}`);
}

before(async () => {
  await pingDb();
  await cleanup();
  app = await buildServer();

  const [board] = await db
    .insert(boards)
    .values({ slug: `${PREFIX}board`, name: "楼层详情板块", description: "", position: 970 })
    .returning({ id: boards.id });
  assert.ok(board);
  boardId = board.id;

  await insertUser("pd_user");
  await insertUser("pd_admin", "admin");
  for (const handle of ["pd_user", "pd_admin"]) await open(handle);
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("读单个楼层", () => {
  test("公开可读，带上所属主题与作者", async () => {
    const created = await createThread("楼层详情测试主题");
    const response = await read(null, `/api/posts/${created.postId}`);
    assert.equal(response.statusCode, 200, response.body);
    const post = response.json();
    assert.equal(post.floor, 1);
    assert.equal(post.thread.id, created.threadId);
    assert.equal(post.thread.title, "楼层详情测试主题");
    assert.equal(post.author.handle, "pd_user");
    assert.match(post.bodyHtml, /首楼正文/);
  });

  test("隐藏的楼层当作不存在", async () => {
    const created = await createThread("会有隐藏楼层的主题");
    const reply = await write("pd_user", "POST", `/api/threads/${created.threadId}/posts`, {
      bodyHtml: "<p>这条楼层会被隐藏。</p>",
    });
    assert.equal(reply.statusCode, 201, reply.body);
    // 回复接口返回的是 { id, floor, ... }，与发主题的 { threadId, postId } 不同。
    const replyId = reply.json().id;

    const visible = await read(null, `/api/posts/${replyId}`);
    assert.equal(visible.statusCode, 200, visible.body);

    await db.execute(sql`update posts set state = ${"hidden"} where id = ${replyId}`);
    try {
      const hidden = await read(null, `/api/posts/${replyId}`);
      assert.equal(hidden.statusCode, 404, hidden.body);
    } finally {
      await db.execute(sql`update posts set state = ${"visible"} where id = ${replyId}`);
    }
  });

  test("已删主题下的楼层当作不存在", async () => {
    const created = await createThread("会被软删的主题");
    await db.execute(sql`update threads set deleted_at = now() where id = ${created.threadId}`);
    try {
      const response = await read(null, `/api/posts/${created.postId}`);
      assert.equal(response.statusCode, 404, response.body);
    } finally {
      await db.execute(sql`update threads set deleted_at = null where id = ${created.threadId}`);
    }
  });

  test("不存在的楼层是 404", async () => {
    const response = await read(null, "/api/posts/00000000-0000-0000-0000-000000000000");
    assert.equal(response.statusCode, 404, response.body);
  });
});

describe("条目进全局检索", () => {
  test("已发布的条目出现在第一页", async () => {
    const created = await write("pd_admin", "POST", "/api/entries", {
      slug: "pd-zebra-entry",
      title: "zebrapublished 条目",
      bodyHtml: "<p>这是已发布的条目正文。</p>",
      status: "published",
    });
    assert.equal(created.statusCode, 201, created.body);

    const search = await read(null, "/api/search?q=zebrapublished");
    assert.equal(search.statusCode, 200, search.body);
    const payload = search.json();
    assert.ok(Array.isArray(payload.entries), search.body);
    assert.equal(payload.entries.length, 1, search.body);
    assert.equal(payload.entries[0].slug, "pd-zebra-entry");
    assert.match(payload.entries[0].title, /zebrapublished/);
  });

  test("草稿不会被搜到", async () => {
    const created = await write("pd_admin", "POST", "/api/entries", {
      slug: "pd-zebra-draft",
      title: "zebradraft 草稿",
      bodyHtml: "<p>草稿正文。</p>",
      status: "draft",
    });
    assert.equal(created.statusCode, 201, created.body);

    const search = await read(null, "/api/search?q=zebradraft");
    assert.equal(search.statusCode, 200, search.body);
    assert.equal(search.json().entries.length, 0, search.body);
  });
});
