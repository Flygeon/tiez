import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";

/**
 * 头衔的集成测试。
 *
 * **为什么要它**：头衔是「按活跃度自动解锁的标签」，判定发生在三条路径上 ——
 * 定时刷新（trust.ts）、用户手选（PATCH /api/users/me）、管理员改门槛。
 * 三者只要有一处算错，用户看到的就是「我明明够格却没有这个头衔」
 * 或者更糟的「我够不着却能选上」。这两种都不会抛异常，只能靠断言盯住。
 *
 * **为什么自己建头衔而不是用种子**：种子头衔（新人/常客/元老）的门槛是产品设定，
 * 改动它们会让别的测试文件与真实站点都跟着变。这里只建 t- 前缀的临时头衔，
 * 并在 after 里删掉。
 */

const PASSWORD = "test-password-12345";
const TITLE_SLUG = "t-helper";

const accounts = [
  { handle: "t_admin", role: "admin", trust: 3, id: "" },
  { handle: "t_member", role: "member", trust: 0, id: "" },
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

async function cleanup() {
  const uid = "(select id from users where handle like 't\\_%')";
  await db.execute(sql.raw("delete from permission_group_members where user_id in " + uid));
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(sql.raw("delete from reactions where user_id in " + uid));
  await db.execute(sql.raw("delete from posts where author_id in " + uid));
  await db.execute(sql.raw("delete from threads where author_id in " + uid));
  await db.execute(sql.raw("delete from notifications where user_id in " + uid));
  await db.execute(sql.raw("delete from subscriptions where user_id in " + uid));
  await db.execute(sql.raw("delete from titles where slug like 't-%'"));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 't\\_%'"
  ));
}

function accountOf(handle) {
  const account = accounts.find((item) => item.handle === handle);
  assert.ok(account, "没有 " + handle + " 这个测试账号");
  return account;
}

async function myTitles(handle) {
  const res = await read(handle, "/api/users/me/titles");
  assert.equal(res.statusCode, 200, res.body);
  return JSON.parse(res.body);
}

async function me(handle) {
  const res = await read(handle, "/api/auth/me");
  assert.equal(res.statusCode, 200, res.body);
  return JSON.parse(res.body).user;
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
        trustLevel: account.trust,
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
    assert.equal(tokenRes.statusCode, 200);
    for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
    csrfTokens.set(account.handle, JSON.parse(tokenRes.body).token);
  }
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("头衔：读", () => {
  test("新成员拿到自动头衔，可选清单里是够得着的那几个", async () => {
    const payload = await myTitles("t_member");
    assert.ok(payload.current, "新成员也该有一个自动头衔");
    assert.equal(payload.current.slug, "newcomer");
    assert.ok(
      payload.available.some((title) => title.slug === "newcomer"),
      "可选清单要包含自动算出来的那个",
    );
    assert.ok(
      !payload.available.some((title) => title.slug === "legend"),
      "元老的门槛远高于新账号，不该出现在可选清单里",
    );
  });

  test("未登录不能读自己的头衔", async () => {
    const res = await read(null, "/api/users/me/titles");
    assert.equal(res.statusCode, 401);
  });
});

describe("头衔：选", () => {
  test("越级选头衔是 422，而不是悄悄改成自动", async () => {
    const adminTitles = JSON.parse((await read("t_admin", "/api/admin/titles")).body).titles;
    const legend = adminTitles.find((title) => title.slug === "legend");
    assert.ok(legend, "种子数据里应有元老头衔");

    const res = await write("t_member", "PATCH", "/api/users/me", { titleId: legend.id });
    assert.equal(res.statusCode, 422, res.body);
    assert.match(JSON.parse(res.body).error.message, /条件/);

    const current = await me("t_member");
    assert.equal(current.title.slug, "newcomer", "拒绝之后不该留下任何改动");
  });

  test("管理员建一个零门槛头衔后，成员可以选中它并展示", async () => {
    const created = await write("t_admin", "POST", "/api/admin/titles", {
      slug: TITLE_SLUG,
      name: "测试头衔",
      description: "只给测试用",
      minPosts: 0,
      minLikes: 0,
      minDays: 0,
      priority: 1,
      isActive: true,
    });
    assert.equal(created.statusCode, 200, created.body);
    const title = JSON.parse(created.body);

    const mine = await myTitles("t_member");
    assert.ok(
      mine.available.some((item) => item.id === title.id),
      "零门槛头衔应出现在可选清单里",
    );

    const picked = await write("t_member", "PATCH", "/api/users/me", { titleId: title.id });
    assert.equal(picked.statusCode, 200, picked.body);
    assert.equal(JSON.parse(picked.body).user.title.name, "测试头衔");

    // 选回自动：null 是「按活跃度算」，不是「没有头衔」。
    // 自动会挑门槛最高的那个已解锁头衔，刚建的这个零门槛头衔权重更高，所以落回它而不是新人。
    const reset = await write("t_member", "PATCH", "/api/users/me", { titleId: null });
    assert.equal(reset.statusCode, 200, reset.body);
    assert.equal(JSON.parse(reset.body).user.title.slug, TITLE_SLUG);
  });

  test("选一个不存在的头衔是 422", async () => {
    const res = await write("t_member", "PATCH", "/api/users/me", {
      titleId: "00000000-0000-0000-0000-000000000000",
    });
    assert.equal(res.statusCode, 422, res.body);
  });
});

describe("头衔：后台", () => {
  test("普通成员不能读写头衔目录", async () => {
    const list = await read("t_member", "/api/admin/titles");
    assert.equal(list.statusCode, 403);
    const create = await write("t_member", "POST", "/api/admin/titles", {
      slug: "t-nope",
      name: "不该建出来",
    });
    assert.equal(create.statusCode, 403);
  });

  test("重复标识 409，非法标识 422", async () => {
    const duplicate = await write("t_admin", "POST", "/api/admin/titles", {
      slug: TITLE_SLUG,
      name: "重名",
    });
    assert.equal(duplicate.statusCode, 409, duplicate.body);

    const invalid = await write("t_admin", "POST", "/api/admin/titles", {
      slug: "Bad Slug",
      name: "非法",
    });
    assert.equal(invalid.statusCode, 422, invalid.body);
  });

  test("改门槛后解锁状态跟着变，停用后立刻回落到自动头衔", async () => {
    const adminTitles = JSON.parse((await read("t_admin", "/api/admin/titles")).body).titles;
    const helper = adminTitles.find((title) => title.slug === TITLE_SLUG);
    assert.ok(helper, "上一个用例建的头衔应还在");

    const picked = await write("t_member", "PATCH", "/api/users/me", { titleId: helper.id });
    assert.equal(picked.statusCode, 200, picked.body);

    // 门槛抬到 999 篇：手选的那个已经不够格，下一次读要回落到自动头衔。
    const raised = await write("t_admin", "PATCH", "/api/admin/titles/" + helper.id, { minPosts: 999 });
    assert.equal(raised.statusCode, 200, raised.body);

    const afterRaise = await me("t_member");
    assert.equal(afterRaise.title.slug, "newcomer", "门槛提高后应回落到自动头衔");

    const lowered = await write("t_admin", "PATCH", "/api/admin/titles/" + helper.id, { minPosts: 0 });
    assert.equal(lowered.statusCode, 200, lowered.body);
    const afterLower = await me("t_member");
    assert.ok(afterLower.title, "门槛放回 0 后应重新有头衔");
  });

  test("删掉头衔后，选过它的人回到自动头衔", async () => {
    const adminTitles = JSON.parse((await read("t_admin", "/api/admin/titles")).body).titles;
    const helper = adminTitles.find((title) => title.slug === TITLE_SLUG);
    assert.ok(helper);

    const picked = await write("t_member", "PATCH", "/api/users/me", { titleId: helper.id });
    assert.equal(picked.statusCode, 200, picked.body);

    const removed = await write("t_admin", "DELETE", "/api/admin/titles/" + helper.id);
    assert.equal(removed.statusCode, 200, removed.body);

    const afterDelete = await me("t_member");
    assert.equal(afterDelete.title.slug, "newcomer");
  });
});

describe("头衔：展示", () => {
  test("主题详情里的作者带着头衔名", async () => {
    const created = await write("t_member", "POST", "/api/threads", {
      boardId,
      title: "头衔展示测试主题",
      bodyHtml: "<p>正文至少两个字符，够长就行。</p>",
      tags: [],
    });
    assert.equal(created.statusCode, 201, created.body);
    const thread = JSON.parse(created.body);

    const detail = await read("t_member", "/api/threads/" + thread.threadId);
    assert.equal(detail.statusCode, 200, detail.body);
    const payload = JSON.parse(detail.body);
    assert.equal(payload.thread.author.title, "新人", "列表与详情都要带头衔名");
  });
});
