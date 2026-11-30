import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

/** 改邮箱：未输码前新址不生效，6 位码只发到新地址；须先设 MAIL_LOG 再动态 import。 */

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
/** 上一段用例从信里抠出来的验证码；确认用例要用它，所以跨用例存着。 */
let pendingCode = "";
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

/** 从邮件正文里取出 6 位验证码：正文里那一行只有码本身。 */
function codeFrom(mail) {
  assert.ok(mail, "应该发出了一封信");
  const match = /^\s*(\d{6})\s*$/m.exec(mail.text);
  assert.ok(match, "邮件正文里找不到 6 位验证码：" + mail.text);
  return match[1];
}

async function me(key) {
  const res = await read(key, "/api/auth/me");
  assert.equal(res.statusCode, 200, res.body);
  return JSON.parse(res.body).user;
}

/** 清场：账号是直接 insert 的，物理删除；email_changes 与 sessions 仍先显式删一遍。 */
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

  /** 无密码账号登录不了，直接把会话写库；被考的是设密码，不是登录。 */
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

  /** 没有邮箱的账号（管理员建号后的初始状态）：改邮箱一样要收码。 */
  const noMail = await db
    .insert(users)
    .values({
      handle: "ec_nomail",
      displayName: "ec_nomail",
      role: "member",
      trustLevel: 0,
    })
    .returning({ id: users.id });
  const noMailSession = await createSession(noMail[0].id, {
    userAgent: "test",
    ipAddress: "10.9.0.3",
  });
  await armSession("ec_nomail", { tiez_session: noMailSession.id });
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("改邮箱", () => {
  test("新邮箱已经被别人占用 → 409，且不发信", async () => {
    const res = await write("ec_alpha", "POST", "/api/auth/email/change", {
      email: "ec_taken@example.test",
    });
    assert.equal(res.statusCode, 409, res.body);
    assert.match(JSON.parse(res.body).error.message, /已经被使用/);
  });

  test("填的是当前邮箱本身（大小写不同）→ 422", async () => {
    const res = await write("ec_alpha", "POST", "/api/auth/email/change", {
      email: "EC_Alpha@example.test",
    });
    assert.equal(res.statusCode, 422, res.body);
    assert.match(JSON.parse(res.body).error.message, /当前邮箱/);
  });

  test("提交之后：旧邮箱仍能登录，me 带 pendingEmail，验证码发到新地址", async () => {
    const res = await write("ec_alpha", "POST", "/api/auth/email/change", {
      email: "alpha-new@example.test",
    });
    assert.equal(res.statusCode, 202, res.body);
    assert.deepEqual(JSON.parse(res.body), { pendingEmail: "alpha-new@example.test" });

    const current = await me("ec_alpha");
    assert.equal(current.email, "ec_alpha@example.test", "输码之前地址不该变");
    assert.equal(current.pendingEmail, "alpha-new@example.test", "me 要能告诉前端「有一个码在等」");

    const oldLogin = await inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { identifier: "ec_alpha@example.test", password: PASSWORD },
    });
    assert.equal(oldLogin.statusCode, 200, "输码之前旧邮箱必须还能登录");

    const mail = mailTo("alpha-new@example.test");
    assert.ok(mail, "提交之后必须给新地址发码");
    assert.match(mail.subject, /确认/);
    assert.match(mail.text, /10 分钟/, "信里要说清码多久失效");
    pendingCode = codeFrom(mail);
  });

  test("确认之后：新邮箱生效并标记已验证，旧邮箱登不上，同一个码不能再用", async () => {
    const wrong = await write("ec_alpha", "POST", "/api/auth/email/change/confirm", {
      code: pendingCode === "000000" ? "111111" : "000000",
    });
    assert.equal(wrong.statusCode, 422, "填错的码不该通过");

    const res = await write("ec_alpha", "POST", "/api/auth/email/change/confirm", {
      code: pendingCode,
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

    const stillIn = await read("ec_alpha", "/api/auth/me");
    assert.equal(
      JSON.parse(stillIn.body).user.email,
      "alpha-new@example.test",
      "换邮箱当场生效，本人这个会话不该被踢下线",
    );

    const again = await write("ec_alpha", "POST", "/api/auth/email/change/confirm", {
      code: pendingCode,
    });
    assert.equal(again.statusCode, 422, "同一个码不能用第二次");

    await attachLogin("ec_alpha", "alpha-new@example.test", PASSWORD);
  });

  test("取消待确认之后 pendingEmail 回到 null，那个码也失效", async () => {
    const res = await write("ec_alpha", "POST", "/api/auth/email/change", {
      email: "alpha-second@example.test",
    });
    assert.equal(res.statusCode, 202, res.body);

    const oldCode = codeFrom(mailTo("alpha-second@example.test"));
    const beforeCancel = await me("ec_alpha");
    assert.equal(beforeCancel.pendingEmail, "alpha-second@example.test");

    const cancel = await write("ec_alpha", "DELETE", "/api/auth/email/change");
    assert.equal(cancel.statusCode, 204, cancel.body);

    const afterCancel = await me("ec_alpha");
    assert.equal(afterCancel.pendingEmail, null);
    assert.equal(afterCancel.email, "alpha-new@example.test", "取消不该动当前邮箱");

    const confirm = await write("ec_alpha", "POST", "/api/auth/email/change/confirm", {
      code: oldCode,
    });
    assert.equal(confirm.statusCode, 422, "取消之后那个码必须失效");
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

  test("没有邮箱的账号：提交新地址也是发码，输对才绑定", async () => {
    const res = await write("ec_nomail", "POST", "/api/auth/email/change", {
      email: "nomail-new@example.test",
    });
    assert.equal(res.statusCode, 202, res.body);
    assert.deepEqual(JSON.parse(res.body), { pendingEmail: "nomail-new@example.test" });

    const stillNone = await me("ec_nomail");
    assert.equal(stillNone.email, null, "输码之前仍然是没邮箱");

    const code = codeFrom(mailTo("nomail-new@example.test"));
    const confirmed = await write("ec_nomail", "POST", "/api/auth/email/change/confirm", { code });
    assert.equal(confirmed.statusCode, 200, confirmed.body);
    assert.equal(JSON.parse(confirmed.body).email, "nomail-new@example.test");

    const current = await me("ec_nomail");
    assert.equal(current.email, "nomail-new@example.test");
    assert.equal(current.emailVerified, true, "能收到码就等于验证过了");
    assert.equal(current.pendingEmail, null, "绑定完不该留下待确认");
  });

  test("已有邮箱的账号换成新地址仍然只发码、不当场生效", async () => {
    const res = await write("ec_alpha", "POST", "/api/auth/email/change", {
      email: "alpha-third@example.test",
    });
    assert.equal(res.statusCode, 202, res.body);
    assert.deepEqual(JSON.parse(res.body), { pendingEmail: "alpha-third@example.test" });

    const current = await me("ec_alpha");
    assert.equal(current.email, "alpha-new@example.test", "已绑定时邮箱不该被直接写掉");
    assert.equal(current.pendingEmail, "alpha-third@example.test");
  });

  test("邮箱还没验证过的账号设密码 → 403", async () => {
    const res = await write("ec_unverified", "POST", "/api/auth/password/set", {
      newPassword: NEW_PASSWORD,
    });
    assert.equal(res.statusCode, 403, res.body);
    assert.match(JSON.parse(res.body).error.message, /验证/);
  });
});
