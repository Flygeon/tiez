import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { buildServer } from "../apps/api/src/server.ts";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, trustRules, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { createSession } from "../apps/api/src/lib/session.ts";
import { sql } from "drizzle-orm";

/**
 * 信任等级的后台与读帖。
 *
 * 这里守的是三件在纯函数里看不到的事：
 *   1. 普通人碰不到后台接口（fail-closed 的权限前缀）。
 *   2. 条件组的合法性在服务端拦住，而不是靠前端不发出坏数据。
 *   3. 读帖上报真的会落库并推动等级 —— 浏览器不上报，读帖条件就永远不达成。
 */

const PASSWORD = "test-password-12345";
const PREFIX = "tr_";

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

function cookieHeader(handle) {
  return jars.get(handle) ?? "";
}

async function open(handle) {
  const session = await createSession(ids.get(handle), { userAgent: "trust-rules-test", ipAddress: "127.0.0.1" });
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
    headers: { cookie: cookieHeader(handle), "x-csrf-token": csrfTokens.get(handle) ?? "" },
    ...(payload === undefined ? {} : { payload }),
  });
}

function read(handle, url) {
  return app.inject({ method: "GET", url, headers: { cookie: cookieHeader(handle) } });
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

async function createThread(handle, title) {
  const response = await write(handle, "POST", "/api/threads", {
    boardId,
    title,
    bodyHtml: "<p>信任规则测试正文，至少两个字符。</p>",
    tags: [],
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json();
}

/**
 * 种子快照。
 *
 * 后台用例会整体搬走 1–3 级（换到 51–53），必须在 before 里先存下来 ——
 * 测试中途失败时 after 还得靠它把库还原，否则下一次跑就没种子可用了。
 */

let seedRules = [];

async function readRules(handle) {
  return (await read(handle, "/api/admin/trust/rules")).json().rules;
}

async function cleanup() {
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
    .values({ slug: `${PREFIX}board`, name: "信任规则板块", description: "", position: 951 })
    .returning({ id: boards.id });
  assert.ok(board);
  boardId = board.id;

  for (const handle of ["tr_admin", "tr_user"]) await insertUser(handle, handle === "tr_admin" ? "admin" : "member");
  for (const handle of ["tr_admin", "tr_user"]) await open(handle);

  seedRules = await db
    .select({ level: trustRules.level, name: trustRules.name, groups: trustRules.groups })
    .from(trustRules)
    .orderBy(trustRules.level);
  assert.ok(seedRules.length >= 3, `种子等级只有 ${seedRules.length} 档`);
});

after(async () => {
  // 用例可能在任何一步失败，还原不做判断地照做：先把等级表恢复成 before 里的样子。
  await db.execute(sql`delete from trust_rules`);
  for (const rule of seedRules) {
    await db.insert(trustRules).values({ level: rule.level, name: rule.name, groups: rule.groups });
  }
  await cleanup();
  await app.close();
  await closeDb();
});

describe("信任等级后台", () => {
  test("普通人读不到也改不了规则", async () => {
    assert.equal((await read("tr_user", "/api/admin/trust/rules")).statusCode, 403);
    const denied = await write("tr_user", "POST", "/api/admin/trust/rules", {
      level: 9,
      name: "偷加的等级",
      groups: [{ conditions: [{ type: "post_count", value: 1 }] }],
    });
    assert.equal(denied.statusCode, 403);
  });

  test("管理员能读到种子里的三档", async () => {
    const response = await read("tr_admin", "/api/admin/trust/rules");
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    const seed = body.rules.filter((rule) => rule.level <= 3);
    assert.deepEqual(seed.map((rule) => rule.level), [1, 2, 3]);
    // reached 是「到达该档的人数」，只可能是数字。
    for (const rule of body.rules) assert.equal(typeof rule.reached, "number");
  });

  test("条件组不合法时逐条说清楚第几级第几组", async () => {
    const cases = [
      [{ groups: [] }, "至少要有一个条件组"],
      [{ groups: [{ conditions: [] }] }, "第 9 级第 1 组至少要有一个条件"],
      [
        {
          groups: [
            {
              conditions: [
                { type: "post_count", value: 1 },
                { type: "post_count", value: 2 },
              ],
            },
          ],
        },
        "第 9 级第 1 组",
      ],
      [{ groups: [{ conditions: [{ type: "post_count", value: 0 }] }] }, "第 9 级第 1 组"],
      [{ groups: [{ conditions: [{ type: "trust_level", value: 0 }] }] }, "第 9 级第 1 组"],
      [{ groups: [{ conditions: [{ type: "trust_level", value: 200 }] }] }, "第 9 级第 1 组"],
    ];
    for (const [patch, expected] of cases) {
      const response = await write("tr_admin", "POST", "/api/admin/trust/rules", {
        level: 9,
        name: "测试等级",
        ...patch,
      });
      assert.equal(response.statusCode, 422, `${JSON.stringify(patch)} -> ${response.body}`);
      assert.ok(
        response.json().error.message.includes(expected),
        `期望含「${expected}」，实际：${response.body}`,
      );
    }
  });

  test("新建、改名、删除", async () => {
    const created = await write("tr_admin", "POST", "/api/admin/trust/rules", {
      level: 9,
      name: "九级",
      groups: [{ conditions: [{ type: "post_count", value: 100000 }] }],
    });
    assert.equal(created.statusCode, 201, created.body);

    const dup = await write("tr_admin", "POST", "/api/admin/trust/rules", {
      level: 9,
      name: "九级",
      groups: [{ conditions: [{ type: "post_count", value: 1 }] }],
    });
    assert.equal(dup.statusCode, 409, dup.body);

    const renamed = await write("tr_admin", "PATCH", "/api/admin/trust/rules/9", { name: "改过名" });
    assert.equal(renamed.statusCode, 200, renamed.body);
    assert.equal((await readRules("tr_admin")).find((rule) => rule.level === 9)?.name, "改过名");

    const removed = await write("tr_admin", "DELETE", "/api/admin/trust/rules/9");
    assert.equal(removed.statusCode, 200, removed.body);
    assert.equal((await readRules("tr_admin")).some((rule) => rule.level === 9), false);
  });

  /**
   * 最后一个等级不能删。
   *
   * 每个测试都是独立用例，谁也不该依赖谁留下的状态 —— 这条要真的删到只剩一个，
   * 所以自己把等级表清空再铺一套一次性的，结束时连同种子一起整表还原。
   */
  test("最后一个等级不能删", async () => {
    try {
      await db.execute(sql`delete from trust_rules`);
      for (const [index, level] of [31, 32, 33].entries()) {
        const response = await write("tr_admin", "POST", "/api/admin/trust/rules", {
          level,
          name: `一次性等级${index + 1}`,
          groups: [{ conditions: [{ type: "post_count", value: 10 * (index + 1) }] }],
        });
        assert.equal(response.statusCode, 201, response.body);
      }
      assert.deepEqual((await readRules("tr_admin")).map((rule) => rule.level), [31, 32, 33]);

      for (const level of [31, 32]) {
        const response = await write("tr_admin", "DELETE", `/api/admin/trust/rules/${level}`);
        assert.equal(response.statusCode, 200, response.body);
      }

      const last = await readRules("tr_admin");
      assert.equal(last.length, 1);
      const refused = await write("tr_admin", "DELETE", `/api/admin/trust/rules/${last[0].level}`);
      assert.equal(refused.statusCode, 409, refused.body);
      assert.ok(refused.json().error.message.includes("至少要保留一个信任等级"), refused.body);
    } finally {
      await db.execute(sql`delete from trust_rules`);
      for (const rule of seedRules) {
        await db.insert(trustRules).values({ level: rule.level, name: rule.name, groups: rule.groups });
      }
    }
  });
});

describe("读帖", () => {
  test("停留够久才记一次，重复读同一帖不累加条数", async () => {
    const created = await createThread("tr_user", "读帖计数的主题");

    const tooShort = await write("tr_user", "POST", `/api/threads/${created.threadId}/read`, { seconds: 2 });
    assert.equal(tooShort.statusCode, 204, tooShort.body);
    let rows = await db.execute(sql`select count(*)::int as n from thread_reads where user_id = ${ids.get("tr_user")}`);
    assert.equal(rows.rows[0].n, 0, "不足 5 秒不该落库");

    const first = await write("tr_user", "POST", `/api/threads/${created.threadId}/read`, { seconds: 30 });
    assert.equal(first.statusCode, 204, first.body);
    const again = await write("tr_user", "POST", `/api/threads/${created.threadId}/read`, { seconds: 12 });
    assert.equal(again.statusCode, 204, again.body);

    rows = await db.execute(sql`select seconds from thread_reads where user_id = ${ids.get("tr_user")}`);
    assert.equal(rows.rows.length, 1, "同一帖只应有一行");
    assert.equal(rows.rows[0].seconds, 30, "秒数取最大值，不累加");
  });

  test("读帖数量达标会推动信任等级", async () => {
    // 临时把 1 级改成「读 2 个帖」，别的条件先撤掉，读完就能验证链路。
    const level1 = seedRules.find((rule) => rule.level === 1);
    assert.ok(level1);
    const patched = await write("tr_admin", "PATCH", "/api/admin/trust/rules/1", {
      groups: [{ conditions: [{ type: "read_thread_count", value: 2 }] }],
    });
    assert.equal(patched.statusCode, 200, patched.body);

    try {
      // 读帖行是「每人每帖一行」，跨用例累积 —— 先把本人的读帖记录清空，
      // 否则别的用例读过的帖子会一起算进来。
      await db.execute(sql`delete from thread_reads where user_id = ${ids.get("tr_user")}`);
      await db.execute(sql`delete from posts where thread_id in (select id from threads where board_id in (select id from boards where slug like ${PREFIX + "%"}))`);
      await db.execute(sql`update users set trust_level = 0 where id = ${ids.get("tr_user")}`);
      const first = await createThread("tr_admin", "读帖升级之一");
      const second = await createThread("tr_admin", "读帖升级之二");
      for (const thread of [first, second]) {
        const response = await write("tr_user", "POST", `/api/threads/${thread.threadId}/read`, { seconds: 20 });
        assert.equal(response.statusCode, 204, response.body);
      }

      const progress = (await read("tr_user", "/api/users/me/trust")).json().progress;
      assert.ok(progress, "登录态应拿到进度");
      assert.equal(progress.stats.readThreadCount, 2);
      assert.equal(progress.level, 1, JSON.stringify(progress));
    } finally {
      await write("tr_admin", "PATCH", "/api/admin/trust/rules/1", { groups: level1.groups });
    }
  });

  test("调高门槛不会把人降级", async () => {
    const before = (await read("tr_user", "/api/auth/me")).json().user.trustLevel;
    assert.equal(before, 1);

    const level1 = seedRules.find((rule) => rule.level === 1);
    assert.ok(level1);

    await write("tr_admin", "PATCH", "/api/admin/trust/rules/1", {
      groups: [{ conditions: [{ type: "post_count", value: 100000 }] }],
    });
    try {
      const created = await createThread("tr_user", "门槛抬到天上之后的一帖");
      await write("tr_user", "POST", `/api/threads/${created.threadId}/read`, { seconds: 20 });
      assert.equal((await read("tr_user", "/api/auth/me")).json().user.trustLevel, 1);
    } finally {
      await write("tr_admin", "PATCH", "/api/admin/trust/rules/1", { groups: level1.groups });
    }
  });
});
