import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

/**
 * 改邮箱的集成测试。
 *
 * **为什么要从信里抠令牌**：新地址没被点开之前不能生效，令牌只存在于那封信里 ——
 * 不把它取出来，就没有第二条路走完「确认」这一步。这也顺带保证令牌不进响应体。
 *
 * **为什么先设 MAIL_LOG 再动态 import**：ESM 的静态 import 会被提升到模块体之前，
 * 那时 env.ts 已经按「没有 MAIL_LOG」解析完了，配置读不回来。
 *
 * **为什么每个请求换一个 remoteAddress**：限流是按 IP 计的（改邮箱 3 次/3 分钟、
 * 登录 5 次/分钟）。用例之间共用 127.0.0.1 会让后一个用例撞上前一个留下的
 * 计数，失败原因变成「限额」而不是被测的行为。
 */

process.env.MAIL_LOG = "true";

const { buildServer } = await import("../apps/api/src/server.ts");
const { closeDb, db, pingDb } = await import("../apps/api/src/db/client.ts");
const { eq, sql } = await import("drizzle-orm");
const { hashPassword } = await import("../apps/api/src/lib/password.ts");
const { createSession } = await import("../apps/api/src/lib/session.ts");
const { sentMails } = await import("../apps/api/src/modules/mail/transport.ts");
const { users } = await import("../apps/api/src/db/schema.ts");

const PASSWORD = "test-password-12345";
const NEW_PASSWORD = "no-password-account-98765";

let app;
/** 上一段用例从信里抠出来的令牌；确认用例要用它，所以跨用例存着。 */
let pendingToken = "";
const jars = new Map();
const csrfTokens = new Map();
let ipSeq = 0;

/** 每个请求一个新来源地址，避免共用同一个限流桶。 */
function nextIp() {
  ipSeq += 1;
  return "10.9." + Math.floor(ipSeq / 250) + "." + ((ipSeq % 250) + 1);
}

function inject(options) {
  return app.inject({ remoteAddress: nextIp(), ...options });
}

function jarFrom(response) {
  const jar = {};
  for (const cookie of response.cookies) jar[cookie.name] = cookie.value;
  return jar;
}

/** 拿会话 cookie + CSRF 令牌。两者缺一，写请求都会 403。 */
async function armSession(key, jar) {
  jars.set(key, jar);
  const tokenRes = await inject({ method: "GET", url: "/api/csrf-token", cookies: jar });
  assert.equal(tokenRes.statusCode, 200, key + " 取 CSRF 令牌失败：" + tokenRes.body);
  for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
  csrfTokens.set(key, JSON.parse(tokenRes.body).token);
}

async function attachLogin(key, identifier, password) {
  const res = await inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { identifier, password },
  });
  assert.equal(res.statusCode, 200, key + " 登录失败：" + res.body);
  const jar = jarFrom(res);
  assert.ok(jar.tiez_session, key + " 没有拿到会话 cookie");
  await armSession(key, jar);
}

async function write(key, method, url, payload) {
  const token = csrfTokens.get(key);
  const jar = jars.get(key);
  assert.ok(jar, "没有 " + key + " 的会话");
  return inject({
    method,
    url,
    cookies: jar,
    headers: token ? { "x-csrf-token": token } : {},
    ...(payload === undefined ? {} : { payload }),
  });
}

async function read(key, url) {
  const jar = key ? jars.get(key) : undefined;
  return inject({ method: "GET", url, ...(jar ? { cookies: jar } : {}) });
}

/** 最近一封发给某个地址的信；没发过就是 undefined。 */
function mailTo(address) {
  const list = sentMails().filter((mail) => mail.to === address);
  return list[list.length - 1];
}

function tokenFrom(mail, route) {
  assert.ok(mail, "应该发出了一封信");
  const match = new RegExp(route + "\\?token=([A-Za-z0-9_-]+)").exec(mail.text);
  assert.ok(match, "邮件正文里找不到 " + route + " 的令牌：" + mail.text);
  return match[1];
}

async function me(key) {
  const res = await read(key, "/api/auth/me");
  assert.equal(res.statusCode, 200, res.body);
  return JSON.parse(res.body).user;
}

/**
 * 清场。
 *
 * 这里的账号是直接 insert 进去的（没有注册流程），所以直接物理删除；
 * email_changes 与 sessions 都有级联，但仍然先删一遍 —— 万一某条级联
 * 被改动过，失败原因会停在「删不掉用户」这种看不出所以然的地方。
 */
async function cleanup() {
  const uid = "(select id from users where handle like 'ec\\_%')";
  await db.execute(sql.raw("delete from email_changes where user_id in " + uid));
  await db.execute(sql.raw("delete from sessions where user_id in " + uid));
  await db.execute(sql.raw("delete from users where handle like 'ec\\_%'"));
}

before(async () => {
  const reachable = await pingDb();
  assert.ok(reachable, "测试需要数据库；请先 npm run db:migrate");

  app = await buildServer();
  await app.ready();
  await cleanup();

  const passwordHash = await hashPassword(PASSWORD);
  const seeded = [
    { key: "ec_alpha", handle: "ec_alpha" },
    { key: "ec_taken", handle: "ec_taken" },
  ];

  for (const account of seeded) {
    await db.insert(users).values({
      handle: account.handle,
      displayName: account.handle,
      email: account.handle + "@example.test",
      passwordHash,
      role: "member",
      trustLevel: 0,
    });
    await attachLogin(account.key, account.handle, PASSWORD);
  }

  /**
   * 没有密码的账号（第三方登录建出来的那种）。
   *
   * 它登录不了 —— 也就拿不到会话。这里直接把会话写进库：被考的是
   * 「设密码」这一步，不是登录。
   */
  const nopass = await db
    .insert(users)
    .values({
      handle: "ec_nopass",
      displayName: "ec_nopass",
      email: "ec_nopass@example.test",
      role: "member",
      trustLevel: 0,
      emailVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  const nopassSession = await createSession(nopass[0].id, { userAgent: "test", ipAddress: "10.9.0.1" });
  await armSession("ec_nopass", { tiez_session: nopassSession.id });

  /** 邮箱还没验证过的无密码账号：设密码要被拒。 */
  const unverified = await db
    .insert(users)
    .values({
      handle: "ec_unverified",
      displayName: "ec_unverified",
      email: "ec_unverified@example.test",
      role: "member",
      trustLevel: 0,
    })
    .returning({ id: users.id });
  const unverifiedSession = await createSession(unverified[0].id, {
    userAgent: "test",
    ipAddress: "10.9.0.2",
  });
  await armSession("ec_unverified", { tiez_session: unverifiedSession.id });
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("改邮箱", () => {
  test("有密码的账号：不传密码或密码不对都是 422，且不发信", async () => {
    const missing = await write("ec_alpha", "POST", "/api/auth/email/change", {
      email: "alpha-new@example.test",
    });
    assert.equal(missing.statusCode, 422, missing.body);
    assert.equal(JSON.parse(missing.body).error.fieldErrors[0].field, "password");

    const wrong = await write("ec_alpha", "POST", "/api/auth/email/change", {
      email: "alpha-new@example.test",
      password: "definitely-not-the-password",
    });
    assert.equal(wrong.statusCode, 422, wrong.body);

    assert.equal(mailTo("alpha-new@example.test"), undefined, "密码不对时不该把信发出去");
  });

  test("新邮箱已经被别人占用 → 409", async () => {
    const res = await write("ec_alpha", "POST", "/api/auth/email/change", {
      email: "ec_taken@example.test",
      password: PASSWORD,
    });
    assert.equal(res.statusCode, 409, res.body);
    assert.match(JSON.parse(res.body).error.message, /已经被使用/);
  });

  test("填的是当前邮箱本身（大小写不同）→ 422", async () => {
    const res = await write("ec_alpha", "POST", "/api/auth/email/change", {
      email: "EC_Alpha@example.test",
      password: PASSWORD,
    });
    assert.equal(res.statusCode, 422, res.body);
    assert.match(JSON.parse(res.body).error.message, /当前邮箱/);
  });

  test("提交之后：旧邮箱仍能登录，me 带 pendingEmail，信里有确认链接", async () => {
    const res = await write("ec_alpha", "POST", "/api/auth/email/change", {
      email: "alpha-new@example.test",
      password: PASSWORD,
    });
    assert.equal(res.statusCode, 202, res.body);
    assert.deepEqual(JSON.parse(res.body), { pendingEmail: "alpha-new@example.test" });

    const current = await me("ec_alpha");
    assert.equal(current.email, "ec_alpha@example.test", "确认之前地址不该变");
    assert.equal(current.pendingEmail, "alpha-new@example.test", "me 要能告诉前端「有一封在等确认」");

    const oldLogin = await inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { identifier: "ec_alpha@example.test", password: PASSWORD },
    });
    assert.equal(oldLogin.statusCode, 200, "确认之前旧邮箱必须还能登录");

    const mail = mailTo("alpha-new@example.test");
    assert.ok(mail, "提交之后必须给新地址发确认信");
    assert.match(mail.subject, /确认/);
    pendingToken = tokenFrom(mail, "/confirm-email");
  });

  test("确认之后：新邮箱生效并标记已验证，旧邮箱登不上，同一链接不能再用", async () => {
    const res = await inject({
      method: "POST",
      url: "/api/auth/email/change/confirm",
      payload: { token: pendingToken },
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(JSON.parse(res.body).email, "alpha-new@example.test");

    const rows = await db
      .select({ email: users.email, emailVerifiedAt: users.emailVerifiedAt })
      .from(users)
      .where(eq(users.handle, "ec_alpha"))
      .limit(1);
    assert.equal(rows[0].email, "alpha-new@example.test");
    assert.ok(rows[0].emailVerifiedAt, "换到一个能收到信的地址，就等于验证过了");

    const oldLogin = await inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { identifier: "ec_alpha@example.test", password: PASSWORD },
    });
    assert.equal(oldLogin.statusCode, 401, "旧邮箱不该还能登录");

    const newLogin = await inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { identifier: "alpha-new@example.test", password: PASSWORD },
    });
    assert.equal(newLogin.statusCode, 200, "新邮箱必须能登录：" + newLogin.body);

    const stale = await read("ec_alpha", "/api/auth/me");
    assert.equal(JSON.parse(stale.body).user, null, "改完邮箱应当把旧会话全部作废");

    const again = await inject({
      method: "POST",
      url: "/api/auth/email/change/confirm",
      payload: { token: pendingToken },
    });
    assert.equal(again.statusCode, 422, "同一个链接不能用第二次");

    await attachLogin("ec_alpha", "alpha-new@example.test", PASSWORD);
  });

  test("取消待确认之后 pendingEmail 回到 null，那封信里的链接也失效", async () => {
    const res = await write("ec_alpha", "POST", "/api/auth/email/change", {
      email: "alpha-second@example.test",
      password: PASSWORD,
    });
    assert.equal(res.statusCode, 202, res.body);

    const oldToken = tokenFrom(mailTo("alpha-second@example.test"), "/confirm-email");
    const beforeCancel = await me("ec_alpha");
    assert.equal(beforeCancel.pendingEmail, "alpha-second@example.test");

    const cancel = await write("ec_alpha", "DELETE", "/api/auth/email/change");
    assert.equal(cancel.statusCode, 204, cancel.body);

    const afterCancel = await me("ec_alpha");
    assert.equal(afterCancel.pendingEmail, null);
    assert.equal(afterCancel.email, "alpha-new@example.test", "取消不该动当前邮箱");

    const confirm = await inject({
      method: "POST",
      url: "/api/auth/email/change/confirm",
      payload: { token: oldToken },
    });
    assert.equal(confirm.statusCode, 422, "取消之后那封信里的链接必须失效");
  });

  test("无密码账号：设密码之后能用新密码登录，当前会话保留", async () => {
    const before = await me("ec_nopass");
    assert.equal(before.hasPassword, false);
    assert.equal(before.emailVerified, true);

    const noPassword = await inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { identifier: "ec_nopass", password: PASSWORD },
    });
    assert.equal(noPassword.statusCode, 401, "没有密码的账号不该被任何密码登进去");

    const tooShort = await write("ec_nopass", "POST", "/api/auth/password/set", {
      newPassword: "short",
    });
    assert.equal(tooShort.statusCode, 422, tooShort.body);

    const set = await write("ec_nopass", "POST", "/api/auth/password/set", {
      newPassword: NEW_PASSWORD,
    });
    assert.equal(set.statusCode, 200, set.body);
    assert.deepEqual(JSON.parse(set.body), { hasPassword: true });

    const login = await inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { identifier: "ec_nopass", password: NEW_PASSWORD },
    });
    assert.equal(login.statusCode, 200, "设完密码必须能用它登录：" + login.body);

    const stillIn = await me("ec_nopass");
    assert.ok(stillIn, "设密码不是改密码，不该把人踢下线");
    assert.equal(stillIn.hasPassword, true);

    const again = await write("ec_nopass", "POST", "/api/auth/password/set", {
      newPassword: NEW_PASSWORD,
    });
    assert.equal(again.statusCode, 409, "已经有密码的账号要走「修改密码」");
  });

  test("邮箱还没验证过的账号设密码 → 403", async () => {
    const res = await write("ec_unverified", "POST", "/api/auth/password/set", {
      newPassword: NEW_PASSWORD,
    });
    assert.equal(res.statusCode, 403, res.body);
    assert.match(JSON.parse(res.body).error.message, /验证/);
  });
});
