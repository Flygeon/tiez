import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { buildServer } from "../apps/api/src/server.ts";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { createSession } from "../apps/api/src/lib/session.ts";
import { evaluateTrustRules } from "../apps/api/src/modules/user/trust.ts";
import { sql } from "drizzle-orm";

/**
 * 信任等级。
 *
 * 门槛写在数据库里（trust_rules），判定是纯函数 evaluateTrustRules。
 * 这里三层都测：判定本身、落库的门槛、以及「什么时候触发重算」有没有接上 ——
 * 判定再正确，没人调用它，等级就永远是 0。
 */

const PASSWORD = "test-password-12345";
const PREFIX = "lv_";

let app;
let boardId = "";
const ids = new Map();
const jars = new Map();
const csrfTokens = new Map();

function readCookies(response) {
  // fastify.inject 的响应头是普通对象，"set-cookie" 是数组（单条时是字符串）。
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

/**
 * 直接建会话，不走登录接口。
 *
 * 登录有 5 次/分钟的限流，而这里要开六个账号的会话 —— 走登录会把自己推到 429。
 * 会话本来就是可以独立创建的（注册与登录都只是它的两个入口）。
 */
async function open(handle) {
  const session = await createSession(ids.get(handle), { userAgent: "trust-test", ipAddress: "127.0.0.1" });
  const csrf = await app.inject({
    method: "GET",
    url: "/api/csrf-token",
    headers: { cookie: `tiez_session=${session.id}` },
  });
  // csrf 响应还会下发一个 secret cookie（名字由实现决定），这里原样带上，
  // 不假设它叫 tiez_csrf。
  const jar = new Map([["tiez_session", session.id]]);
  for (const [name, value] of readCookies(csrf)) jar.set(name, value);
  const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  jars.set(handle, cookie);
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
    bodyHtml: "<p>信任等级测试正文，至少两个字符。</p>",
    tags: [],
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json();
}

async function cleanup() {
  // 先删主题：threads.board_id 是 restrict，直接删板块会被外键拦住。
  await db.execute(sql`delete from threads where board_id in (select id from boards where slug like ${PREFIX + "%"})`);
  await db.execute(sql`delete from boards where slug like ${PREFIX + "%"}`);
  await db.execute(sql`delete from reactions where user_id in (select id from users where handle like ${PREFIX + "%"})`);
  await db.execute(sql`update users set status = ${"deleted"}, handle = ${"gone_"} || substr(id::text, 1, 16), display_name = ${"gone_"} || substr(id::text, 1, 16), email = ${"gone_"} || substr(id::text, 1, 16) where handle like ${PREFIX + "%"}`);
}

before(async () => {
  await pingDb();
  await cleanup();
  app = await buildServer();

  const [board] = await db
    .insert(boards)
    .values({ slug: `${PREFIX}board`, name: "信任等级板块", description: "", position: 950 })
    .returning({ id: boards.id });
  assert.ok(board);
  boardId = board.id;

  for (const handle of ["lv_new", "lv_liked", "lv_bulk", "lv_fan1", "lv_fan2", "lv_fan3"]) {
    await insertUser(handle);
  }
  for (const handle of ["lv_new", "lv_liked", "lv_bulk", "lv_fan1", "lv_fan2", "lv_fan3"]) {
    await open(handle);
  }
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("信任等级", () => {
  test("判定：种子里的三档门槛与边界", () => {
    // 与 0025_trust_rules.sql 的种子一致：1 级两组 OR，2、3 级组内 AND。
    const rules = [
      {
        level: 1,
        name: "初次参与",
        groups: [
          { conditions: [{ type: "post_count", value: 5 }] },
          { conditions: [{ type: "received_likes", value: 3 }] },
        ],
      },
      {
        level: 2,
        name: "稳定贡献",
        groups: [
          {
            conditions: [
              { type: "post_count", value: 25 },
              { type: "received_likes", value: 15 },
              { type: "account_age_days", value: 7 },
            ],
          },
        ],
      },
      {
        level: 3,
        name: "社区中坚",
        groups: [
          {
            conditions: [
              { type: "post_count", value: 100 },
              { type: "received_likes", value: 60 },
              { type: "account_age_days", value: 30 },
            ],
          },
        ],
      },
    ];
    const stats = (postCount, receivedLikes, accountAgeDays) => ({
      postCount,
      threadCount: 0,
      receivedLikes,
      accountAgeDays,
      readThreadCount: 0,
      readSeconds: 0,
    });

    assert.equal(evaluateTrustRules(rules, stats(0, 0, 0)).level, 0);
    assert.equal(evaluateTrustRules(rules, stats(5, 0, 0)).level, 1);
    assert.equal(evaluateTrustRules(rules, stats(0, 3, 0)).level, 1);
    assert.equal(evaluateTrustRules(rules, stats(4, 2, 3)).level, 0);
    assert.equal(evaluateTrustRules(rules, stats(25, 15, 7)).level, 2);
    assert.equal(evaluateTrustRules(rules, stats(24, 15, 7)).level, 1);
    assert.equal(evaluateTrustRules(rules, stats(100, 60, 30)).level, 3);
    assert.equal(evaluateTrustRules(rules, stats(100, 60, 29)).level, 2);
  });

  test("判定：引用已达到的等级、循环依赖与读帖条件", () => {
    const rules = [
      {
        level: 1,
        name: "一",
        groups: [{ conditions: [{ type: "read_thread_count", value: 3 }] }],
      },
      {
        level: 2,
        name: "二",
        groups: [{ conditions: [{ type: "trust_level", value: 1 }] }],
      },
    ];
    const stats = {
      postCount: 0,
      threadCount: 0,
      receivedLikes: 0,
      accountAgeDays: 0,
      readThreadCount: 3,
      readSeconds: 0,
    };
    // 2 级的条件只引用 1 级：1 级达成后 2 级跟着达成。
    assert.equal(evaluateTrustRules(rules, stats).level, 2);
    // 只读 2 个帖时两级都不到。
    assert.equal(evaluateTrustRules(rules, { ...stats, readThreadCount: 2 }).level, 0);

    // 3 级引用 4 级、4 级引用 3 级 —— 谁都等不到谁，报循环且不升级。
    const cyclic = [
      { level: 3, name: "三", groups: [{ conditions: [{ type: "trust_level", value: 4 }] }] },
      { level: 4, name: "四", groups: [{ conditions: [{ type: "trust_level", value: 3 }] }] },
    ];
    const result = evaluateTrustRules(cyclic, stats);
    assert.equal(result.level, 0);
    assert.deepEqual([...result.cycles].sort(), [3, 4]);
  });

  test("发满 5 个主题后升到 1 级", async () => {
    for (let index = 0; index < 5; index += 1) {
      await createThread("lv_new", `信任等级第一档 ${index}`);
    }
    assert.equal((await read("lv_new", "/api/auth/me")).json().user.trustLevel, 1);
  });

  test("只发一帖但收到 3 个赞也能升到 1 级", async () => {
    const created = await createThread("lv_liked", "被赞三次的主题");
    assert.equal((await read("lv_liked", "/api/auth/me")).json().user.trustLevel, 0);

    for (const fan of ["lv_fan1", "lv_fan2", "lv_fan3"]) {
      const response = await write(fan, "PUT", `/api/posts/${created.postId}/reaction`, { pressed: true });
      assert.equal(response.statusCode, 200, response.body);
    }

    assert.equal((await read("lv_liked", "/api/auth/me")).json().user.trustLevel, 1);
  });

  test("满 100 帖、60 赞、30 天时升到 3 级并成为 veteran", async () => {
    const created = await createThread("lv_bulk", "第三档的门槛");

    // 直接造数据：走接口发满 100 帖要跑 100 次请求，而这里要验的是「重算接上了没有」，
    // 不是「发帖接口能不能用」。
    await db.execute(sql`
      insert into posts (thread_id, author_id, floor, body_md, body_html, body_text, state)
      select ${created.threadId}, ${ids.get("lv_bulk")}, g, ${"x"}, ${"<p>x</p>"}, ${"x"}, ${"visible"}
      from generate_series(2, 100) g
    `);
    // 楼层号从 threads.post_seq 领，直接插帖子不会推它 —— 不校准的话下一条回复会撞回 1 楼。
    await db.execute(sql`update threads set post_seq = 100, post_count = 100 where id = ${created.threadId}`);

    await db.execute(sql`
      insert into users (handle, display_name, email, password_hash, role, status)
      select ${"lv_bulkfan_"} || g, ${"bulk fan"}, ${"lv_bulkfan_"} || g || ${"@test.local"}, ${"x"}, ${"member"}, ${"active"}
      from generate_series(1, 60) g
    `);
    await db.execute(sql`
      insert into reactions (post_id, user_id)
      select ${created.postId}, id from users where handle like ${"lv_bulkfan_%"}
    `);

    await db.execute(sql`update users set created_at = now() - interval '40 days' where id = ${ids.get("lv_bulk")}`);

    const reply = await write("lv_bulk", "POST", `/api/threads/${created.threadId}/posts`, {
      bodyHtml: "<p>叫醒一下重算。</p>",
    });
    assert.equal(reply.statusCode, 201, reply.body);

    const me = await read("lv_bulk", "/api/auth/me");
    assert.equal(me.json().user.trustLevel, 3);
    assert.equal(me.json().user.role, "veteran");
  });

  test("等级不会因为取消点赞掉下来", async () => {
    const before = (await read("lv_liked", "/api/auth/me")).json().user.trustLevel;
    const rows = (await db.execute(sql`select id from posts where author_id = ${ids.get("lv_liked")} limit 1`)).rows;
    assert.ok(rows[0]);
    const response = await write("lv_fan1", "PUT", `/api/posts/${rows[0].id}/reaction`, { pressed: false });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal((await read("lv_liked", "/api/auth/me")).json().user.trustLevel, before);
  });
});