import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";

/**
 * 用户名修改开关（user.handleChangeEnabled，默认关）。
 *
 * **为什么要它**：用户名不只是登录名 —— 它出现在每个楼层、每处引用、
 * 以及别人写下的 @ 里。允许随便改，历史讨论里的「你」就全部变成指向陌生人的死链。
 * 所以这是一道由管理员把守的门，而门最怕两件事：
 *   1. 关着的时候其实能从别的路径绕过去（所以每条写路径都要打一遍）；
 *   2. 打开之后把「唯一」也一起打开了（所以占用与大小写两种撞车都要打）。
 *
 * **为什么要顺着开关改两遍**：只测「打开后能改」会漏掉「关掉后改不回去」。
 * 关掉之后必须立刻回到 403，否则开关只是一次性的。
 *
 * **为什么清理要按 id 而不是按 handle 前缀**：本文件会把账号改名，
 * 改完的名字不再带 h_ 前缀 —— 按前缀清就会留下一个占着唯一键的孤儿账号。
 */

const PASSWORD = "test-password-12345";

const accounts = [
  { handle: "h_admin", role: "admin", trust: 3, id: "" },
  { handle: "h_owner", role: "member", trust: 0, id: "" },
  { handle: "h_taken", role: "member", trust: 0, id: "" },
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

/** 改设置并要求成功，失败时带上响应体，免得只看到 422 不知道哪一项。 */
async function setSettingsOk(values) {
  const res = await write("h_admin", "PUT", "/api/admin/settings", { values });
  assert.equal(res.statusCode, 200, "改设置失败：" + res.body);
  return JSON.parse(res.body);
}

/** 改自己的资料。真实路径是 PATCH /api/users/me（不是 /api/auth/profile）。 */
async function patchProfile(handle, payload) {
  return write(handle, "PATCH", "/api/users/me", payload);
}

/** 当前登录账号自己的 handle —— 改名之后不能再用常量当预期值。 */
async function currentHandle(handle) {
  const res = await read(handle, "/api/auth/me");
  assert.equal(res.statusCode, 200, res.body);
  const user = JSON.parse(res.body).user;
  assert.ok(user, handle + " 应该有会话");
  return user.handle;
}

async function publicConfig() {
  const res = await read(null, "/api/public/config");
  assert.equal(res.statusCode, 200, res.body);
  return JSON.parse(res.body);
}

/**
 * 清场。
 *
 * 账号可能已经被改名，所以先按 id 精确清理，再按 h_ 前缀兜一层
 * （覆盖改名失败、或注册流程里多出来的那种情况）。
 * 最后把开关按回默认的 false —— 它是全站设置，漏回去会让别的测试文件的预期失真。
 */
async function cleanup() {
  const ids = accounts.filter((account) => account.id).map((account) => "'" + account.id + "'");
  const byId = ids.length > 0 ? " or id in (" + ids.join(", ") + ")" : "";
  const uid = "(select id from users where handle like 'h\\_%'" + byId + ")";

  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(sql.raw("delete from posts where author_id in " + uid));
  await db.execute(sql.raw("delete from threads where author_id in " + uid));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 'h\\_%'" + byId
  ));
}

before(async () => {
  const reachable = await pingDb();
  assert.ok(reachable, "测试需要数据库；请先 npm run db:migrate");

  app = await buildServer();
  await app.ready();
  await cleanup();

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
  // 开关是全站状态：哪怕某个用例中途失败，也要把它按回默认的关。
  await setSettingsOk({ "user.handleChangeEnabled": false });
  await cleanup();
  await app.close();
  await closeDb();
});

describe("用户名开关：默认关闭", () => {
  test("公开配置默认 false，改名被 403 拒绝且话术指向用户名", async () => {
    const config = await publicConfig();
    assert.equal(config.handleChangeEnabled, false, "默认不允许用户自己改用户名");

    const res = await patchProfile("h_owner", { handle: "h_owner_renamed" });
    assert.equal(res.statusCode, 403, "开关关着时改名必须被拒：" + res.body);
    assert.ok(res.body.includes("用户名"), "话术要指出是用户名不让改：" + res.body);

    assert.equal(await currentHandle("h_owner"), "h_owner", "被拒之后用户名一个字符都不能变");
  });

  test("开关只管用户名：关着的时候改显示名仍然可以", async () => {
    const res = await patchProfile("h_owner", { displayName: "h 的新显示名" });
    assert.equal(res.statusCode, 200, "显示名与用户名是两回事，不该被同一个开关管理：" + res.body);
    assert.equal(JSON.parse(res.body).user.displayName, "h 的新显示名");
  });

  test("普通成员改不了这个开关", async () => {
    const res = await write("h_owner", "PUT", "/api/admin/settings", {
      values: { "user.handleChangeEnabled": true },
    });
    assert.equal(res.statusCode, 403, "开关只能由管理员拨");

    assert.equal((await publicConfig()).handleChangeEnabled, false, "被拒之后设置不能变");
  });
});

describe("用户名开关：打开之后", () => {
  test("管理员打开后改名成功，/api/auth/me 立刻反映新名字", async () => {
    await setSettingsOk({ "user.handleChangeEnabled": true });
    assert.equal((await publicConfig()).handleChangeEnabled, true, "公开配置要跟着开关变");

    const res = await patchProfile("h_owner", { handle: "h_renamed" });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(JSON.parse(res.body).user.handle, "h_renamed");

    // 会话里存的只是 user id，所以改名不该把人踢下线 —— 但读出来的必须是新名字。
    assert.equal(await currentHandle("h_owner"), "h_renamed");
  });

  test("改成别人占用的用户名 409，大小写变体同样 409", async () => {
    const res = await patchProfile("h_owner", { handle: "h_taken" });
    assert.equal(res.statusCode, 409, "用户名被占用是冲突：" + res.body);
    assert.ok(res.body.includes("用户名"), res.body);

    // 唯一索引是 on lower(handle)：H_TAKEN 与 h_taken 是同一个人，不能两个人各占一份。
    const upper = await patchProfile("h_owner", { handle: "H_TAKEN" });
    assert.equal(upper.statusCode, 409, "大小写不同不算不同的用户名");

    assert.equal(await currentHandle("h_owner"), "h_renamed", "两次被拒之后用户名不变");
  });

  test("只改自己的大小写不报冲突，并且确实写进去了", async () => {
    const before = await currentHandle("h_owner");
    assert.equal(before, "h_renamed");

    const res = await patchProfile("h_owner", { handle: "H_RENAMED" });
    assert.equal(res.statusCode, 200, "只改大小写不该撞自己：" + res.body);
    assert.equal(JSON.parse(res.body).user.handle, "H_RENAMED");
    assert.equal(await currentHandle("h_owner"), "H_RENAMED");

    // 改过去之后，原来的小写写法就成了别人的禁地。
    const taken = await patchProfile("h_taken", { handle: "h_renamed" });
    assert.equal(taken.statusCode, 409, "旧的大小写不因为改名而释放");
  });

  test("形状不合法的用户名在进门之前就被拒（422）", async () => {
    const tooShort = await patchProfile("h_taken", { handle: "h" });
    assert.equal(tooShort.statusCode, 422, "用户名至少 3 个字符");

    const badChar = await patchProfile("h_taken", { handle: "h 名字" });
    assert.equal(badChar.statusCode, 422, "用户名只能包含字母、数字与下划线");

    const tooLong = await patchProfile("h_taken", { handle: "h_" + "x".repeat(32) });
    assert.equal(tooLong.statusCode, 422, "用户名最多 32 个字符");

    const nothing = await patchProfile("h_taken", {});
    assert.equal(nothing.statusCode, 422, "空请求不能返回 200，否则会让人以为改成功了");

    assert.equal(await currentHandle("h_taken"), "h_taken", "这几次失败都不该改动用户名");
  });

  test("重新关掉之后立刻回到 403", async () => {
    await setSettingsOk({ "user.handleChangeEnabled": false });
    assert.equal((await publicConfig()).handleChangeEnabled, false);

    const res = await patchProfile("h_taken", { handle: "h_taken_after_off" });
    assert.equal(res.statusCode, 403, "开关不是一个一次性闸门：" + res.body);
    assert.equal(await currentHandle("h_taken"), "h_taken");
  });
});
