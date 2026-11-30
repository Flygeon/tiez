import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";

/** 关注成员：关注/取关幂等、不能关注自己、计数与列表、被关注通知不重复、首页「关注」筛选。 */

const PASSWORD = "test-password-12345";

const accounts = [
  { handle: "f_alice", id: "" },
  { handle: "f_bob", id: "" },
  { handle: "f_carol", id: "" },
];

let app;
let boardId = "";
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

async function read(handle, url) {
  return app.inject({ method: "GET", url, ...(handle ? { cookies: jars.get(handle) } : {}) });
}

async function readJson(handle, url) {
  const res = await read(handle, url);
  assert.equal(res.statusCode, 200, url + "：" + res.body);
  return JSON.parse(res.body);
}

async function followNotificationCount(recipientId) {
  const rows = await db.execute(
    sql`select count(*)::int as n from notifications where user_id = ${recipientId} and kind = 'follow'`,
  );
  return rows.rows[0].n;
}

/** 清场：follows 与 notifications 随用户级联删除；主题要先删，作者外键不级联。 */
async function cleanup() {
  const uid = "(select id from users where handle like 'f\\_%')";
  await db.execute(sql.raw("delete from posts where author_id in " + uid));
  await db.execute(sql.raw("delete from threads where author_id in " + uid));
  await db.execute(sql.raw("delete from follows where follower_id in " + uid + " or followee_id in " + uid));
  await db.execute(sql.raw("delete from notifications where user_id in " + uid + " or actor_id in " + uid));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 'f\\_%'"
  ));
}

before(async () => {
  assert.ok(await pingDb(), "测试需要数据库；请先 npm run db:migrate");
  app = await buildServer();
  await app.ready();
  await cleanup();

  const boardRows = await db.execute(sql`select id from boards order by created_at limit 1`);
  assert.ok(boardRows.rows[0], "测试需要至少一个板块；请先 npm run db:seed");
  boardId = boardRows.rows[0].id;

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
        trustLevel: 1,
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

describe("关注与取关", () => {
  test("未登录不能关注，也不能关注自己", async () => {
    const anon = await app.inject({ method: "PUT", url: "/api/users/f_bob/follow" });
    assert.notEqual(anon.statusCode, 204, "未登录不该关注成功");

    const self = await write("f_alice", "PUT", "/api/users/f_alice/follow");
    assert.equal(self.statusCode, 422, self.body);
  });

  test("关注不存在的成员返回 404", async () => {
    const res = await write("f_alice", "PUT", "/api/users/f_nobody/follow");
    assert.equal(res.statusCode, 404, res.body);
  });

  test("关注幂等，计数、viewerFollows 与列表随之变化", async () => {
    assert.equal((await write("f_alice", "PUT", "/api/users/f_bob/follow")).statusCode, 204);
    assert.equal((await write("f_alice", "PUT", "/api/users/F_Bob/follow")).statusCode, 204, "重复关注且大小写不同也应成功");

    const bob = await readJson("f_alice", "/api/users/f_bob");
    assert.equal(bob.stats.followers, 1);
    assert.equal(bob.viewerFollows, true);

    const anonView = await readJson(null, "/api/users/f_bob");
    assert.equal(anonView.viewerFollows, null, "未登录看不到关注状态");

    const selfView = await readJson("f_bob", "/api/users/f_bob");
    assert.equal(selfView.viewerFollows, null, "看自己时为 null");

    const alice = await readJson(null, "/api/users/f_alice");
    assert.equal(alice.stats.following, 1);

    const followers = await readJson(null, "/api/users/f_bob/followers");
    assert.deepEqual(followers.users.map((u) => u.handle), ["f_alice"]);
    const following = await readJson(null, "/api/users/f_alice/following");
    assert.deepEqual(following.users.map((u) => u.handle), ["f_bob"]);
  });

  test("被关注只通知一次：取关再关注，未读通知还在就不重复发", async () => {
    const bobId = accounts[1].id;
    assert.equal(await followNotificationCount(bobId), 1);

    assert.equal((await write("f_alice", "DELETE", "/api/users/f_bob/follow")).statusCode, 204);
    const afterUnfollow = await readJson("f_alice", "/api/users/f_bob");
    assert.equal(afterUnfollow.stats.followers, 0);
    assert.equal(afterUnfollow.viewerFollows, false);

    assert.equal((await write("f_alice", "PUT", "/api/users/f_bob/follow")).statusCode, 204);
    assert.equal(await followNotificationCount(bobId), 1, "未读的同人关注通知存在时不再发");

    const inbox = await readJson("f_bob", "/api/notifications");
    const follow = inbox.notifications.find((item) => item.kind === "follow");
    assert.ok(follow, "收件箱应有 follow 通知");
    assert.equal(follow.actor.handle, "f_alice");
    assert.equal(follow.thread, null);
  });

  test("取关是幂等的", async () => {
    assert.equal((await write("f_carol", "DELETE", "/api/users/f_bob/follow")).statusCode, 204);
  });
});

describe("首页「关注」筛选", () => {
  test("只列出关注的人发的主题；未登录 401；非法筛选 422", async () => {
    await db.execute(sql`
      insert into threads (board_id, author_id, title)
      values (${boardId}, ${accounts[1].id}, 'f_bob 的主题'), (${boardId}, ${accounts[2].id}, 'f_carol 的主题')
    `);

    const list = await readJson("f_alice", "/api/threads?filter=following");
    const titles = list.threads.map((thread) => thread.title);
    assert.ok(titles.includes("f_bob 的主题"), "关注的人的主题应出现");
    assert.ok(!titles.includes("f_carol 的主题"), "没关注的人的主题不该出现");

    const anon = await read(null, "/api/threads?filter=following");
    assert.equal(anon.statusCode, 401, anon.body);

    const bad = await read("f_alice", "/api/threads?filter=nope");
    assert.equal(bad.statusCode, 422, bad.body);
  });
});
