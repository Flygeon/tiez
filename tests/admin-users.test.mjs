import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";

/** 成员管理：删除方式由审计痕迹决定（有则软删、无则物理删），权限现授现收。 */

const PASSWORD = "test-password-12345";

const accounts = [
  { handle: "u_admin", role: "admin", trust: 3, id: "" },
  { handle: "u_mod", role: "moderator", trust: 3, id: "" },
  { handle: "u_member", role: "member", trust: 0, id: "" },
  { handle: "u_target", role: "member", trust: 0, id: "" },
];

let app;
const jars = new Map();
const csrfTokens = new Map();

function cookiesOf(handle) {
  const jar = jars.get(handle);
  assert.ok(jar, "没有 " + handle + " 的会话");
  return jar;
}

/** 写请求：cookie 里必须同时有会话与 CSRF secret，另带 x-csrf-token。 */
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

/** 直接建一个账号，不登录 —— 用来造「从未登录、没有痕迹」的样本。 */
async function insertUser(handle, role, status) {
  const rows = await db
    .insert(users)
    .values({
      handle,
      displayName: handle,
      email: handle + "@test.invalid",
      passwordHash: await hashPassword(PASSWORD),
      role,
      ...(status ? { status } : {}),
    })
    .returning({ id: users.id });
  return rows[0].id;
}

/** 读一页成员列表，返回解析后的 users 数组。 */
async function listUsers(query) {
  const res = await read("u_admin", "/api/admin/users" + (query ? "?" + query : ""));
  assert.equal(res.statusCode, 200, "读成员列表失败：" + res.body);
  return JSON.parse(res.body).users;
}

/** 清场：先清引用用户的表（posts.author_id 是 restrict），再清权限授予，最后软删账号腾出唯一键。 */
async function cleanup() {
  const uid = "(select id from users where handle like 'u\\_%')";
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(sql.raw("delete from posts where author_id in " + uid));
  await db.execute(sql.raw("delete from threads where author_id in " + uid));
  await db.execute(sql.raw("delete from reactions where user_id in " + uid));
  await db.execute(sql.raw("delete from subscriptions where user_id in " + uid));
  await db.execute(sql.raw("delete from notifications where user_id in " + uid));
  await db.execute(sql.raw("delete from entries where created_by in " + uid));
  // 改名前缀不能带原 handle（q 搜索会串），同时改 displayName，且只取 id 前 16 位。
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where left(handle, 2) = 'u_'"
  ));
}

before(async () => {
  const reachable = await pingDb();
  assert.ok(reachable, "测试需要数据库；请先 npm run db:migrate");

  app = await buildServer();
  await app.ready();
  await cleanup();

  const boardRows = await db.select({ id: boards.id }).from(boards).limit(1);
  assert.ok(boardRows[0]?.id, "测试需要至少一个板块；请先 npm run db:seed");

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
    assert.ok(jar.tiez_session, account.handle + " 没有拿到会话 cookie");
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
describe("成员列表", () => {
  test("未登录 401，维护者 403，管理员 200", async () => {
    const anonymous = await read(null, "/api/admin/users");
    assert.equal(anonymous.statusCode, 401);

    // 成员管理是 admin:users 这一项，维护者默认没有它 —— 维护者要管人，走治理台。
    const moderator = await read("u_mod", "/api/admin/users");
    assert.equal(moderator.statusCode, 403, "维护者不该能进成员管理");

    const admin = await read("u_admin", "/api/admin/users");
    assert.equal(admin.statusCode, 200);
    const payload = JSON.parse(admin.body);
    assert.ok(Array.isArray(payload.users), "要带成员数组");
    assert.equal(typeof payload.total, "number");
  });

  test("列表带最后活跃时间，从未登录的是 null", async () => {
    await insertUser("u_never", "member");

    const rows = await listUsers("q=u_never&limit=10");
    const never = rows.find((row) => row.handle === "u_never");
    assert.ok(never, "按 handle 搜不到刚建的账号");
    // 没登录过 lastSeenAt 必须是 null，否则前端「从未登录」一档永不出现。
    assert.equal(never.lastSeenAt, null);

    const self = (await listUsers("q=u_admin&limit=10")).find((row) => row.handle === "u_admin");
    assert.ok(self, "搜不到管理员自己");
    assert.match(self.lastSeenAt, /^\d{4}-\d{2}-\d{2}T/, "登录过的账号要有 ISO 时间");
  });

  test("按状态筛选：禁言后不在正常档里", async () => {
    const suspend = await write("u_admin", "PUT", "/api/admin/users/" + accounts[3].id + "/suspension", { suspended: true });
    assert.equal(suspend.statusCode, 200, "禁言失败：" + suspend.body);

    const suspended = await listUsers("status=suspended&limit=50");
    assert.ok(suspended.some((row) => row.handle === "u_target"), "禁言档里应有 u_target");
    assert.ok(!suspended.some((row) => row.handle === "u_member"), "禁言档里不该有正常账号");

    const active = await listUsers("status=active&limit=50");
    assert.ok(active.some((row) => row.handle === "u_member"), "正常档里应有 u_member");
    assert.ok(!active.some((row) => row.handle === "u_target"), "正常档里不该有已禁言账号");

    const restore = await write("u_admin", "PUT", "/api/admin/users/" + accounts[3].id + "/suspension", { suspended: false });
    assert.equal(restore.statusCode, 200, "解禁失败：" + restore.body);
  });
});

describe("禁言与解禁", () => {
  test("禁言后可解禁，重复禁言是幂等的", async () => {
    const first = await write("u_admin", "PUT", "/api/admin/users/" + accounts[3].id + "/suspension", { suspended: true });
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(JSON.parse(first.body).status, "suspended");

    // 重复点一次不该报错：前端两个管理员同时点，第二个用户看到 409 会以为坏了。
    const again = await write("u_admin", "PUT", "/api/admin/users/" + accounts[3].id + "/suspension", { suspended: true });
    assert.equal(again.statusCode, 200, "重复禁言应幂等：" + again.body);
    assert.equal(JSON.parse(again.body).status, "suspended");

    const restored = await write("u_admin", "PUT", "/api/admin/users/" + accounts[3].id + "/suspension", { suspended: false });
    assert.equal(restored.statusCode, 200, restored.body);
    assert.equal(JSON.parse(restored.body).status, "active");
  });

  test("不能禁言自己", async () => {
    const res = await write("u_admin", "PUT", "/api/admin/users/" + accounts[0].id + "/suspension", { suspended: true });
    assert.equal(res.statusCode, 422, "禁言自己应被拒：" + res.body);
    assert.match(JSON.parse(res.body).error.message, /自己/);
  });

  test("已注销的账号不能再改状态", async () => {
    const id = await insertUser("u_gone", "member", "deleted");
    const res = await write("u_admin", "PUT", "/api/admin/users/" + id + "/suspension", { suspended: true });
    assert.equal(res.statusCode, 422, "改已注销账号应被拒：" + res.body);
    assert.match(JSON.parse(res.body).error.message, /注销/);
  });

  test("只授予 admin:users 的成员能禁言，但进不了设置页", async () => {
    const grant = await write("u_admin", "PUT", "/api/admin/privileges/" + accounts[2].id, { grants: ["admin:users"] });
    assert.equal(grant.statusCode, 200, "授权失败：" + grant.body);


    const suspend = await write("u_member", "PUT", "/api/admin/users/" + accounts[3].id + "/suspension", { suspended: true });
    assert.equal(suspend.statusCode, 200, "被授予 admin:users 后应能禁言：" + suspend.body);
    const restore = await write("u_member", "PUT", "/api/admin/users/" + accounts[3].id + "/suspension", { suspended: false });
    assert.equal(restore.statusCode, 200);

    // 一扇门不等于四扇门：拿到成员管理不该顺带进站点设置。
    const settings = await read("u_member", "/api/admin/settings");
    assert.equal(settings.statusCode, 403, "admin:users 不该能读站点设置");

    const revoke = await write("u_admin", "PUT", "/api/admin/privileges/" + accounts[2].id, { grants: [] });
    assert.equal(revoke.statusCode, 200, "收回失败：" + revoke.body);

    const denied = await write("u_member", "PUT", "/api/admin/users/" + accounts[3].id + "/suspension", { suspended: true });
    assert.equal(denied.statusCode, 403, "收回后应立刻失效：" + denied.body);
  });
});

describe("删除账号", () => {
  test("没有痕迹的账号物理删除", async () => {
    await insertUser("u_ghost", "member");
    const rows = await listUsers("q=u_ghost&limit=10");
    const ghost = rows.find((row) => row.handle === "u_ghost");
    assert.ok(ghost, "刚建的账号应出现在列表里");

    const res = await write("u_admin", "DELETE", "/api/admin/users/" + ghost.id);
    assert.equal(res.statusCode, 200, "删除失败：" + res.body);
    assert.equal(JSON.parse(res.body).mode, "hard", "没有审计痕迹时应物理删除");

    // 物理删除后连「已注销」都查不到 —— 它是真的不在了。
    const after = await listUsers("q=u_ghost&status=deleted&limit=10");
    assert.equal(after.length, 0, "物理删除后不该还能查到");
  });

  test("有痕迹的账号软删除，且从默认列表消失", async () => {
    const id = await insertUser("u_traced", "member");
    // 建一次禁言再解禁：审计表因此有了这个人的记录，物理删除会被外键拒绝。
    const suspend = await write("u_admin", "PUT", "/api/admin/users/" + id + "/suspension", { suspended: true });
    assert.equal(suspend.statusCode, 200, suspend.body);
    const restore = await write("u_admin", "PUT", "/api/admin/users/" + id + "/suspension", { suspended: false });
    assert.equal(restore.statusCode, 200, restore.body);

    const res = await write("u_admin", "DELETE", "/api/admin/users/" + id);
    assert.equal(res.statusCode, 200, "删除失败：" + res.body);
    assert.equal(JSON.parse(res.body).mode, "soft", "有审计痕迹时应软删除");

    const visible = await listUsers("q=u_traced&limit=10");
    assert.equal(visible.length, 0, "默认列表不该显示已注销账号");

    const deleted = await listUsers("q=u_traced&status=deleted&limit=10");
    assert.equal(deleted.length, 1, "已注销档里应能查到");
  });

  test("不能删除自己", async () => {
    const res = await write("u_admin", "DELETE", "/api/admin/users/" + accounts[0].id);
    assert.equal(res.statusCode, 422, "删自己应被拒：" + res.body);
    assert.match(JSON.parse(res.body).error.message, /自己/);
  });

  test("只被授予 admin:users 的成员仍然删不了账号", async () => {
    const victim = await insertUser("u_victim", "member");
    const grant = await write("u_admin", "PUT", "/api/admin/privileges/" + accounts[2].id, { grants: ["admin:users"] });
    assert.equal(grant.statusCode, 200, grant.body);

    // 权限判定每次查授予表，现授立即生效；重登反而会撞 5 次/分钟限流。

    const res = await write("u_member", "DELETE", "/api/admin/users/" + victim);
    assert.equal(res.statusCode, 403, "删除仍应只有管理员能做：" + res.body);
    assert.match(JSON.parse(res.body).error.message, /管理员/);

    const revoke = await write("u_admin", "PUT", "/api/admin/privileges/" + accounts[2].id, { grants: [] });
    assert.equal(revoke.statusCode, 200, revoke.body);
  });
});
