import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { auditLogs, users } from "../apps/api/src/db/schema.ts";
import { hashPassword, verifyPassword } from "../apps/api/src/lib/password.ts";
import { SESSION_COOKIE } from "../apps/api/src/lib/session.ts";
import { buildServer } from "../apps/api/src/server.ts";

/**
 * 管理员重置密码的集成测试。
 *
 * **为什么要它**：这条路把一串明文密码交到另一个人的手里，而且是本站唯一的
 * 「账号找回」通道。它坏掉的方式都很安静：
 *   - 忘记踢旧会话 → 知道旧密码的人照样在里面；
 *   - 旧密码没真的失效 → 重置等于没做；
 *   - 把明文密码写进审计日志 → 一次性凭证变成永久凭证。
 * 三条各测一次。
 *
 * **为什么用 verifyPassword 直接对库里的哈希**：登录限流是 5 次/分钟，
 * 用「拿旧密码去登录」来验证失效会连着撞限流，而且分不清「密码不对」与「被限流」。
 * 哈希比对是同一件事的直接观察；「新密码能登录」那条仍然走真实登录，端到端跑一次。
 */

const PASSWORD = "test-password-12345";

const accounts = [
  { handle: "p_admin", role: "admin", id: "", client: null },
  { handle: "p_mod", role: "moderator", id: "", client: null },
  { handle: "p_member", role: "member", id: "", client: null },
  { handle: "p_target", role: "member", id: "", client: null },
];

let app;

/** 登录并拿到 cookie 与 CSRF 令牌。 */
async function login(handle, password) {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { identifier: handle, password },
  });
  assert.equal(res.statusCode, 200, handle + " 登录失败：" + res.body);
  const jar = {};
  for (const cookie of res.cookies) jar[cookie.name] = cookie.value;
  assert.ok(jar[SESSION_COOKIE], handle + " 没有拿到会话 cookie");

  const tokenRes = await app.inject({ method: "GET", url: "/api/csrf-token", cookies: jar });
  assert.equal(tokenRes.statusCode, 200, "取 CSRF 令牌失败");
  for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
  return { jar, token: JSON.parse(tokenRes.body).token };
}

async function read(client, url) {
  return app.inject({
    method: "GET",
    url,
    ...(client ? { cookies: client.jar } : {}),
  });
}

async function send(client, method, url, payload) {
  return app.inject({
    method,
    url,
    cookies: client ? client.jar : {},
    headers: client ? { "x-csrf-token": client.token } : {},
    ...(payload === undefined ? {} : { payload }),
  });
}

async function resetPassword(client, targetId) {
  return send(client, "POST", "/api/admin/users/" + targetId + "/password-reset");
}

async function passwordHashOf(userId) {
  const rows = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId));
  return rows[0].passwordHash;
}

async function cleanup() {
  const uid = "(select id from users where left(handle, 2) = 'p_')";
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(sql.raw("delete from sessions where user_id in " + uid));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where left(handle, 2) = 'p_'"
  ));
}

before(async () => {
  assert.ok(await pingDb(), "测试需要数据库；请先 npm run db:migrate");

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
      })
      .returning({ id: users.id });
    account.id = rows[0].id;
  }

  // 目标账号先登录一次：既是「重置要踢掉的那条会话」，也是「旧密码本来能用」的证据。
  accounts[3].client = await login("p_target", PASSWORD);
  accounts[0].client = await login("p_admin", PASSWORD);
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("谁可以重置", () => {
  test("未登录 401，维护者 403", async () => {
    const anonymous = await resetPassword(null, accounts[3].id);
    // 未登录的**写**请求先撞 CSRF 栅栏，还没走到身份判定 —— 所以是 403 不是 401。
    // 浏览器里的正常流程永远带令牌，这个顺序只在脚本里看得见，无关安全。
    assert.equal(anonymous.statusCode, 403, "写请求先撞 CSRF：" + anonymous.body);

    accounts[1].client = await login("p_mod", PASSWORD);
    const moderator = await resetPassword(accounts[1].client, accounts[3].id);
    assert.equal(moderator.statusCode, 403, "维护者不该能重置别人密码：" + moderator.body);
  });

  test("管理员重置成功：返回一次性密码", async () => {
    const res = await resetPassword(accounts[0].client, accounts[3].id);
    assert.equal(res.statusCode, 200, "重置失败：" + res.body);

    const payload = JSON.parse(res.body);
    assert.equal(payload.handle, "p_target");
    assert.equal(typeof payload.password, "string");
    // generateStrongPassword 默认 20 位，且去掉了 0/O/1/l/I 这些肉眼易混字符。
    assert.equal(payload.password.length, 20, "临时密码长度应为 20");
    assert.doesNotMatch(payload.password, /[0O1lI]/, "不该出现易混字符");
    assert.equal(payload.revokedSessions, 1, "目标账号那条会话应被踢掉");

    // 存下来给后面的用例用：这是唯一一次能看到明文的机会。
    accounts[3].newPassword = payload.password;
  });
});

describe("重置之后", () => {
  test("旧密码失效，新密码可用", async () => {
    const hash = await passwordHashOf(accounts[3].id);
    assert.equal(await verifyPassword(hash, PASSWORD), false, "旧密码必须失效");
    assert.equal(await verifyPassword(hash, accounts[3].newPassword), true, "新密码必须可用");
  });

  test("原来那条会话立刻失效", async () => {
    // 重置密码的场景几乎总是「有人知道了旧密码」，那个人的会话不能因为
    // 「他不知道新密码」就继续有权。
    const res = await read(accounts[3].client, "/api/auth/me");
    assert.equal(JSON.parse(res.body).user, null, "旧会话应已失效");
  });

  test("新密码能登录", async () => {
    accounts[3].client = await login("p_target", accounts[3].newPassword);
    const me = await read(accounts[3].client, "/api/auth/me");
    assert.equal(me.statusCode, 200);
    assert.equal(JSON.parse(me.body).user.handle, "p_target");
  });
});

describe("边界", () => {
  test("已注销账号不能重置", async () => {
    const id = (
      await db
        .insert(users)
        .values({
          handle: "p_gone",
          displayName: "p_gone",
          email: "p_gone@test.invalid",
          passwordHash: await hashPassword(PASSWORD),
          role: "member",
          status: "deleted",
        })
        .returning({ id: users.id })
    )[0].id;

    const res = await resetPassword(accounts[0].client, id);
    assert.equal(res.statusCode, 422, "已注销账号应被拒：" + res.body);
    assert.match(JSON.parse(res.body).error.message, /注销/);
  });

  test("不存在的账号 404", async () => {
    const res = await resetPassword(accounts[0].client, "00000000-0000-4000-8000-000000000000");
    assert.equal(res.statusCode, 404, res.body);
  });

  test("只授予 admin:users 的成员能重置，收回后立刻不能", async () => {
    const grant = await send(accounts[0].client, "PUT", "/api/admin/privileges/" + accounts[2].id, {
      grants: ["admin:users"],
    });
    assert.equal(grant.statusCode, 200, grant.body);
    accounts[2].client = await login("p_member", PASSWORD);

    // 每次请求都重查授予表，不用重新登录也能立刻生效。
    const allowed = await resetPassword(accounts[2].client, accounts[3].id);
    assert.equal(allowed.statusCode, 200, "被授予 admin:users 后应能重置：" + allowed.body);

    const revoke = await send(accounts[0].client, "PUT", "/api/admin/privileges/" + accounts[2].id, { grants: [] });
    assert.equal(revoke.statusCode, 200, revoke.body);

    const denied = await resetPassword(accounts[2].client, accounts[3].id);
    assert.equal(denied.statusCode, 403, "收回后应立刻失效：" + denied.body);
  });
});

describe("审计", () => {
  test("留下条目，但不留明文密码", async () => {
    const rows = await db
      .select({ action: auditLogs.action, after: auditLogs.after, actorId: auditLogs.actorId })
      .from(auditLogs)
      .where(and(eq(auditLogs.targetId, accounts[3].id), eq(auditLogs.action, "user.password.reset")));

    assert.ok(rows.length >= 2, "每次重置都应留一条审计，实际：" + rows.length);

    // 明文密码绝不能出现在日志里：日志长期留存，留一份可用密码
    // 等于把一次性凭证变成永久凭证。
    const serialized = JSON.stringify(rows);
    assert.ok(!serialized.includes(accounts[3].newPassword), "审计里不该有明文密码");
    assert.ok(rows.some((row) => row.actorId === accounts[0].id), "应记录是谁重置的");
    assert.ok(rows.every((row) => typeof row.after.revokedSessions === "number"), "after 里应只有被踢会话数");
  });
});
