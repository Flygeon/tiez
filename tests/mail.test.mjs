import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

/** 邮件通道：测试自带收信箱才能拿到令牌；先设 MAIL_LOG 再动态 import；未知邮箱也回 202 防枚举。 */

process.env.MAIL_LOG = "true";

const { buildServer } = await import("../apps/api/src/server.ts");
const { closeDb, db, pingDb } = await import("../apps/api/src/db/client.ts");
const { sql } = await import("drizzle-orm");
const { hashPassword } = await import("../apps/api/src/lib/password.ts");
const { sentMails } = await import("../apps/api/src/modules/mail/transport.ts");
const { users } = await import("../apps/api/src/db/schema.ts");

const PASSWORD = "test-password-12345";
const NEW_PASSWORD = "brand-new-password-98765";

const accounts = [
  { handle: "ml_admin", role: "admin", trust: 3, id: "" },
  { handle: "ml_user", role: "member", trust: 0, id: "" },
];

let app;
const jars = new Map();
const csrfTokens = new Map();

function cookiesOf(handle) {
  const jar = jars.get(handle);
  assert.ok(jar, "没有 " + handle + " 的会话");
  return jar;
}

function jarFrom(response) {
  const jar = {};
  for (const cookie of response.cookies) jar[cookie.name] = cookie.value;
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

/** 匿名写请求：找回/重设密码在 CSRF 豁免名单内，只对无会话的人有意义。 */
async function anonWrite(url, payload) {
  return app.inject({ method: "POST", url, payload });
}

async function setSettingsOk(values) {
  const res = await write("ml_admin", "PUT", "/api/admin/settings", { values });
  assert.equal(res.statusCode, 200, "改设置失败：" + res.body);
  return JSON.parse(res.body);
}

/** 注册。匿名入口，不带 cookie 也不带令牌。 */
async function register(handle) {
  return app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      handle,
      displayName: handle,
      email: handle + "@test.invalid",
      password: PASSWORD,
    },
  });
}

/** 走真实登录，返回状态码与 jar（成功时才建会话）。 */
async function tryLogin(handle, password) {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { identifier: handle, password },
  });
  return { statusCode: res.statusCode, jar: res.statusCode === 200 ? jarFrom(res) : null };
}

/** 最近一封发给某个地址的信；没发过就是 undefined。 */
function mailTo(address) {
  const list = sentMails().filter((mail) => mail.to === address);
  return list[list.length - 1];
}

/** 从邮件正文里抠出链接上的令牌。令牌只在那封信里。 */
function tokenFrom(mail, route) {
  assert.ok(mail, "应该发出了一封信");
  const match = new RegExp(route + "\\?token=([A-Za-z0-9_-]+)").exec(mail.text);
  assert.ok(match, "邮件正文里找不到 " + route + " 的令牌：" + mail.text);
  return match[1];
}

/** 从邮件正文里取出 6 位验证码：正文里那一行只有码本身。 */
function codeFrom(mail) {
  assert.ok(mail, "应该发出了一封信");
  const match = /^\s*(\d{6})\s*$/m.exec(mail.text);
  assert.ok(match, "邮件正文里找不到 6 位验证码：" + mail.text);
  return match[1];
}

async function me(handle) {
  const res = await read(handle, "/api/auth/me");
  assert.equal(res.statusCode, 200, res.body);
  const user = JSON.parse(res.body).user;
  assert.ok(user, handle + " 应该有会话");
  return user;
}

/** 清场：令牌表要显式删（软删用户不会带走），邮件设置按回默认值以免影响别的文件。 */
async function cleanup() {
  const uid = "(select id from users where handle like 'ml\\_%')";
  await db.execute(sql.raw("delete from auth_tokens where user_id in " + uid));
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 'ml\\_%'"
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

    const jar = jarFrom(login);
    assert.ok(jar.tiez_session, account.handle + " 没有拿到会话 cookie");
    jars.set(account.handle, jar);

    const tokenRes = await app.inject({ method: "GET", url: "/api/csrf-token", cookies: jar });
    assert.equal(tokenRes.statusCode, 200);
    for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
    csrfTokens.set(account.handle, JSON.parse(tokenRes.body).token);
  }
});

after(async () => {
  // 邮件设置是全站状态：哪怕某个用例中途失败，也要按回默认值。
  await setSettingsOk({
    "mail.passwordResetEnabled": true,
    "mail.emailVerificationRequired": false,
    "registration.mode": "open",
  });
  await cleanup();
  await app.close();
  await closeDb();
});

describe("邮箱验证", () => {
  test("没有开启验证要求时，注册即视为已验证，能直接发帖", async () => {
    const res = await register("ml_instant");
    assert.equal(res.statusCode, 201, res.body);

    const user = JSON.parse(res.body).user;
    assert.equal(user.emailVerified, true, "没配邮件通道却要求验证，等于把所有人关在门外");
    assert.ok(user.capabilities.includes("write"), "未验证要求关闭时应当能写");
    assert.ok(user.capabilities.includes("create_thread"));

    const jar = jarFrom(res);
    assert.ok(jar.tiez_session, "注册要顺手把会话建起来");
  });

  test("开启验证要求后：新账号能读不能写，填对验证码立刻恢复", async () => {
    await setSettingsOk({ "mail.emailVerificationRequired": true });

    const res = await register("ml_pending");
    assert.equal(res.statusCode, 201, res.body);

    const user = JSON.parse(res.body).user;
    assert.equal(user.emailVerified, false);
    assert.ok(!user.capabilities.includes("write"), "没验证邮箱之前不该能写");
    assert.ok(!user.capabilities.includes("create_thread"));
    assert.ok(user.capabilities.includes("read"), "读不受影响 —— 拦的是发帖不是浏览");

    const mail = mailTo("ml_pending@test.invalid");
    assert.ok(mail, "开启验证后注册必须发信");
    assert.match(mail.subject, /验证/);
    assert.match(mail.text, /10 分钟/, "信里要说清码多久失效");
    const code = codeFrom(mail);

    // 验证码要登录态提交（验的是「我的邮箱」），所以先备好会话与 CSRF 令牌。
    const jar = jarFrom(res);
    jars.set("ml_pending", jar);
    const tokenRes = await app.inject({ method: "GET", url: "/api/csrf-token", cookies: jar });
    for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
    csrfTokens.set("ml_pending", JSON.parse(tokenRes.body).token);

    const wrongCode = code === "000000" ? "111111" : "000000";
    const wrong = await write("ml_pending", "POST", "/api/auth/email/verify", { code: wrongCode });
    assert.equal(wrong.statusCode, 422, "填错的验证码不该通过");

    const verified = await write("ml_pending", "POST", "/api/auth/email/verify", { code });
    assert.equal(verified.statusCode, 200, verified.body);
    assert.equal(JSON.parse(verified.body).verified, true);

    const after = await me("ml_pending");
    assert.equal(after.emailVerified, true);
    assert.ok(after.capabilities.includes("write"), "验证完必须立刻能写");

    const again = await write("ml_pending", "POST", "/api/auth/email/verify", { code });
    assert.equal(again.statusCode, 422, "同一个码不能用第二次");

    // 后面两条 resend 用例分别要「已验证」和「未开启验证」两种前提，先把开关按回去。
    await setSettingsOk({ "mail.emailVerificationRequired": false });
  });

  test("已验证的人再点「重新发送」是 422", async () => {
    const res = await write("ml_pending", "POST", "/api/auth/email/resend");
    assert.equal(res.statusCode, 422, res.body);
    assert.match(JSON.parse(res.body).error.message, /已经验证/);
  });

  test("没开启验证要求时，「重新发送」也是 422", async () => {
    const res = await write("ml_user", "POST", "/api/auth/email/resend");
    assert.equal(res.statusCode, 422, res.body);
    assert.match(JSON.parse(res.body).error.message, /没有开启邮箱验证/);
  });
});

describe("找回密码", () => {
  test("不存在的邮箱也回 202，且不发信", async () => {
    const before = sentMails().length;
    const res = await anonWrite("/api/auth/password/forgot", { email: "nobody-here@test.invalid" });

    assert.equal(res.statusCode, 202, "回 404 就等于告诉别人这个邮箱没注册过：" + res.body);
    assert.equal(JSON.parse(res.body).ok, true);
    assert.equal(sentMails().length, before, "没有这个账号就不该发信");
  });

  test("真邮箱：发信、令牌改密码、旧密码失效、令牌只能用一次", async () => {
    const res = await anonWrite("/api/auth/password/forgot", { email: "ml_user@test.invalid" });
    assert.equal(res.statusCode, 202, res.body);

    const mail = mailTo("ml_user@test.invalid");
    assert.ok(mail, "有账号就必须发信");
    assert.match(mail.text, /30 分钟/);
    assert.match(mail.text, /所有已登录的设备都会被退出/);
    const token = tokenFrom(mail, "/reset-password");

    const reset = await anonWrite("/api/auth/password/reset", { token, password: NEW_PASSWORD });
    assert.equal(reset.statusCode, 200, reset.body);
    assert.ok(JSON.parse(reset.body).revokedSessions >= 1, "改完密码要把别的设备踢掉");

    const oldLogin = await tryLogin("ml_user", PASSWORD);
    assert.equal(oldLogin.statusCode, 401, "旧密码必须立刻失效");

    const newLogin = await tryLogin("ml_user", NEW_PASSWORD);
    assert.equal(newLogin.statusCode, 200, "新密码要能登录");

    // 上面的登录已经换了会话，把测试自己要用的那套换成新的。
    const jar = newLogin.jar;
    jars.set("ml_user", jar);
    const tokenRes = await app.inject({ method: "GET", url: "/api/csrf-token", cookies: jar });
    for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
    csrfTokens.set("ml_user", JSON.parse(tokenRes.body).token);

    const reuse = await anonWrite("/api/auth/password/reset", { token, password: "another-password-123" });
    assert.equal(reuse.statusCode, 422, "同一个令牌不能改第二次密码");
    assert.match(JSON.parse(reuse.body).error.message, /失效/);
  });

  test("乱写的令牌 422，太短的密码 422", async () => {
    const bogus = await anonWrite("/api/auth/password/reset", {
      token: "not-a-real-token",
      password: NEW_PASSWORD,
    });
    assert.equal(bogus.statusCode, 422);

    const weak = await anonWrite("/api/auth/password/reset", { token: "not-a-real-token", password: "short" });
    assert.equal(weak.statusCode, 422, weak.body);
  });

  test("关掉找回密码后，这条入口 403", async () => {
    await setSettingsOk({ "mail.passwordResetEnabled": false });

    const res = await anonWrite("/api/auth/password/forgot", { email: "ml_user@test.invalid" });
    assert.equal(res.statusCode, 403, res.body);
    assert.match(JSON.parse(res.body).error.message, /没有开启/);
  });
});
