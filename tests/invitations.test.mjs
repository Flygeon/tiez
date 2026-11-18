import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";

/**
 * 邀请码的集成测试。
 *
 * **为什么要它**：邀请码是三件事拼在一起的 —— 「谁能发」（后台权限）、
 * 「发了能不能用」（状态机：active / revoked / expired / used_up）、
 * 「用错了要不要退名额」（注册失败时不能白吃一次）。
 * 这三处任何一处判错都不会抛异常：码发不出去管理员只会以为是自己点错了，
 * 名额被白吃则要等到第 N 个人注册失败才被发现。
 *
 * **为什么注册请求不走 write()**：/api/auth/register 在 CSRF 豁免名单里
 * （未登录的人没有会话，也就没有 token 可带），它是一条匿名入口。
 *
 * **为什么每个用例结束都把 registration.mode 改回 open**：
 * 注册模式是全站状态，忘了改回去，后面所有测试文件的注册都会被挡在门外。
 *
 * **为什么注册请求总数要卡住**：POST /api/auth/register 有 10 次/分钟/IP 的限速，
 * 而 app.inject 的 IP 全是同一个。本文件一共只发 8 次注册请求。
 */

const PASSWORD = "test-password-12345";

/** 码表去掉了容易读错的 I / O / 0 / 1 —— 邀请码是要被人抄下来转发的。 */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** 直接插库造「过期码」用的固定码，方便清理时按值定位。 */
const EXPIRED_CODE = "TESTEXPIRED00001";

const accounts = [
  { handle: "i_admin", role: "admin", trust: 3, id: "" },
  { handle: "i_mod", role: "moderator", trust: 3, id: "" },
  { handle: "i_member", role: "member", trust: 0, id: "" },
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
  const res = await write("i_admin", "PUT", "/api/admin/settings", { values });
  assert.equal(res.statusCode, 200, "改设置失败：" + res.body);
  return JSON.parse(res.body);
}

/**
 * 注册。它就是一条匿名请求：不带 cookie、不带 CSRF token。
 * inviteCode 不传表示「这个人根本没填码」，传空串表示「填了但是空的」。
 */
async function register(handle, inviteCode) {
  return app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      handle,
      displayName: handle,
      email: handle + "@test.invalid",
      password: PASSWORD,
      ...(inviteCode === undefined ? {} : { inviteCode }),
    },
  });
}

/** 生成一张邀请码并要求成功，返回 invitation 对象。 */
async function createCode(options) {
  const res = await write("i_admin", "POST", "/api/admin/invitations", options ?? {});
  assert.equal(res.statusCode, 200, "生成邀请码失败：" + res.body);
  return JSON.parse(res.body).invitation;
}

/**
 * 造一张「已经过期」的码。
 *
 * 走插库而不是接口：expiresInDays 的下限是 1 天，接口造不出过去的时间。
 * 两个用例都要用它，所以 on conflict 保证幂等。
 */
async function insertExpiredCode() {
  await db.execute(sql`
    insert into invitation_codes (code, note, created_by, max_uses, expires_at)
    values (${EXPIRED_CODE}, ${"i 已过期"}, ${accounts[0].id}::uuid, 1, now() - interval '1 day')
    on conflict (code) do update set expires_at = now() - interval '1 day'
  `);
}

/** 从后台列表里按码取一行 —— 列表是管理员唯一能看到状态的地方。 */
async function codeRow(code) {
  const res = await read("i_admin", "/api/admin/invitations");
  assert.equal(res.statusCode, 200, res.body);
  return JSON.parse(res.body).invitations.find((item) => item.code === code);
}

/**
 * 清场。
 *
 * 顺序有依据：先清引用 users 与 invitation_codes 的两张关系表，
 * 再清码本身（created_by 是 set null，不显式删就会留一堆孤儿码），
 * 最后软删除账号并腾出 handle / email 两个唯一键。
 * 注册流程建出来的号（i_join*）与固定账号同一个前缀，一并收走。
 */
async function cleanup() {
  const uid = "(select id from users where handle like 'i\\_%')";
  await db.execute(sql.raw(
    "delete from invitation_redemptions where user_id in " + uid +
    " or code_id in (select id from invitation_codes where created_by in " + uid + ")"
  ));
  await db.execute(sql.raw(
    "delete from invitation_codes where created_by in " + uid + " or code = '" + EXPIRED_CODE + "'"
  ));
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 'i\\_%'"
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
  // 注册模式是全站状态：哪怕某个用例中途失败，也要把它按回默认值。
  await setSettingsOk({ "registration.mode": "open" });
  await cleanup();
  await app.close();
  await closeDb();
});

describe("邀请码：生成与查看", () => {
  test("管理员生成码：16 位，只含去混淆字符集，默认只能用一次", async () => {
    const invitation = await createCode({ note: "i 用例一" });

    assert.equal(invitation.code.length, 16);
    for (const char of invitation.code) {
      assert.ok(CODE_ALPHABET.includes(char), "码里出现了不在码表里的字符：" + char);
    }
    assert.equal(invitation.maxUses, 1, "不传 maxUses 时默认只能用一次");
    assert.equal(invitation.usedCount, 0);
    assert.equal(invitation.remaining, 1);
    assert.equal(invitation.status, "active");
    assert.equal(invitation.note, "i 用例一");

    // 谁发的只有列表视图会 join 出来；创建响应不带这个字段。
    const row = await codeRow(invitation.code);
    assert.equal(row.createdByHandle, "i_admin", "列表要能看出这张码是谁发的");

    // 两张码不能撞车：码是随机值，撞了就等于给了陌生人一张有效的码。
    const another = await createCode({});
    assert.notEqual(another.code, invitation.code);
  });

  test("maxUses = 0 表示不限次数：remaining 是 null 而不是 0", async () => {
    const invitation = await createCode({ maxUses: 0 });
    assert.equal(invitation.maxUses, 0);
    assert.equal(invitation.remaining, null, "不限次数的码算不出「还剩几次」，不能拿 0 冒充");
    assert.equal(invitation.status, "active");
  });

  test("过期时间由 expiresInDays 算出来，越界值被拒", async () => {
    const invitation = await createCode({ expiresInDays: 7 });
    assert.ok(invitation.expiresAt, "传了天数就要有过期时间");
    const days = (new Date(invitation.expiresAt).getTime() - Date.now()) / 86_400_000;
    assert.ok(days > 6.9 && days <= 7, "过期时间应是 7 天后，实际：" + days);

    const tooLong = await write("i_admin", "POST", "/api/admin/invitations", { expiresInDays: 4000 });
    assert.equal(tooLong.statusCode, 422, "4000 天超出 3650 的上限");
    const tooShort = await write("i_admin", "POST", "/api/admin/invitations", { expiresInDays: 0 });
    assert.equal(tooShort.statusCode, 422, "0 天不是合法值，想永不过期应该不传");
  });
});

describe("邀请码：谁能进这扇门", () => {
  test("匿名 401，普通成员与维护者 403，管理员 200", async () => {
    const anonymous = await read(null, "/api/admin/invitations");
    assert.equal(anonymous.statusCode, 401);

    const member = await read("i_member", "/api/admin/invitations");
    assert.equal(member.statusCode, 403, "普通成员不该看到邀请码");

    const moderator = await read("i_mod", "/api/admin/invitations");
    assert.equal(moderator.statusCode, 403, "维护者同样不该看到邀请码");

    const admin = await read("i_admin", "/api/admin/invitations");
    assert.equal(admin.statusCode, 200);
    assert.ok(Array.isArray(JSON.parse(admin.body).invitations));

    // 写路径也要一样地关着 —— 只看不发的权限没有意义，能发才是能放人进来。
    const memberCreate = await write("i_member", "POST", "/api/admin/invitations", {});
    assert.equal(memberCreate.statusCode, 403);
    const moderatorCreate = await write("i_mod", "POST", "/api/admin/invitations", {});
    assert.equal(moderatorCreate.statusCode, 403);
  });

  test("只授了 admin:users 的成员可以管理邀请码", async () => {
    const member = accounts.find((account) => account.handle === "i_member");

    const granted = await write("i_admin", "PUT", "/api/admin/privileges/" + member.id, {
      grants: ["admin:users"],
    });
    assert.equal(granted.statusCode, 200, granted.body);

    const list = await read("i_member", "/api/admin/invitations");
    assert.equal(list.statusCode, 200, "admin:users 就是这扇门的钥匙");

    const created = await write("i_member", "POST", "/api/admin/invitations", { maxUses: 2 });
    assert.equal(created.statusCode, 200, "有 admin:users 的人应该能发码");

    // 但审计日志不在这把钥匙的射程内：能发码的人不能顺带看到/删掉所有人的留痕。
    const audit = await read("i_member", "/api/admin/audit");
    assert.equal(audit.statusCode, 403);

    const revoked = await write("i_admin", "PUT", "/api/admin/privileges/" + member.id, {
      grants: [],
    });
    assert.equal(revoked.statusCode, 200);
    const after = await read("i_member", "/api/admin/invitations");
    assert.equal(after.statusCode, 403, "收回后必须立刻拒绝");
  });
});

describe("邀请码：作废与状态", () => {
  test("作废后状态变 revoked，再作废一次 422，不存在的 id 404", async () => {
    const invitation = await createCode({ note: "i 待作废" });

    const res = await write("i_admin", "DELETE", "/api/admin/invitations/" + invitation.id);
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(JSON.parse(res.body), { id: invitation.id });

    const row = await codeRow(invitation.code);
    assert.equal(row.status, "revoked");
    assert.ok(row.revokedAt, "作废要落时间，否则事后无法判断什么时候停的");

    const again = await write("i_admin", "DELETE", "/api/admin/invitations/" + invitation.id);
    assert.equal(again.statusCode, 422, "已经作废的码再作废一次是重复操作，不是成功");
    assert.ok(again.body.includes("作废"), "话术要指向「已经作废」，而不是泛泛的校验失败");

    const missing = await write(
      "i_admin",
      "DELETE",
      "/api/admin/invitations/00000000-0000-0000-0000-000000000000",
    );
    assert.equal(missing.statusCode, 404);
  });

  test("过期码在列表里是 expired，剩下三次的码是 active", async () => {
    await insertExpiredCode();

    const expired = await codeRow(EXPIRED_CODE);
    assert.ok(expired, "过期码仍要留在列表里，否则管理员会以为自己没发过");
    assert.equal(expired.status, "expired", "状态是算出来的：时间过了就是 expired，不必有人去改库");

    const fresh = await createCode({ maxUses: 3 });
    const row = await codeRow(fresh.code);
    assert.equal(row.status, "active");
    assert.equal(row.remaining, 3);
  });
});

describe("邀请码：注册", () => {
  test("仅邀请模式：不带码 422 说要邀请，带码 201 并吃掉一次名额", async () => {
    await setSettingsOk({ "registration.mode": "invitation" });
    const invitation = await createCode({ maxUses: 1, note: "i 注册用" });

    const noCode = await register("i_join_nocode");
    assert.equal(noCode.statusCode, 422, "仅邀请模式下缺码是表单问题（422），不是禁止访问（403）");
    assert.ok(noCode.body.includes("邀请"), "话术要让人知道该去补邀请码：" + noCode.body);

    const withCode = await register("i_join_one", invitation.code);
    assert.equal(withCode.statusCode, 201, withCode.body);
    assert.equal(JSON.parse(withCode.body).user.handle, "i_join_one");

    const used = await codeRow(invitation.code);
    assert.equal(used.usedCount, 1, "注册成功必须吃掉一次名额，否则一张码能用无限次");
    assert.equal(used.remaining, 0);
    assert.equal(used.status, "used_up", "用完的码要显示 used_up，而不是还挂着 active");

    const second = await register("i_join_two", invitation.code);
    assert.equal(second.statusCode, 422);
    assert.ok(
      second.body.includes("无效或已用完"),
      "码用完后再用要直说原因，否则用户会以为是码抄错了：" + second.body,
    );
  });

  test("码的大小写与连字符被归一化：小写、四位一组插连字符都能用", async () => {
    await setSettingsOk({ "registration.mode": "invitation" });
    const invitation = await createCode({ maxUses: 3, note: "i 归一化" });

    const lower = await register("i_join_lower", invitation.code.toLowerCase());
    assert.equal(lower.statusCode, 201, "邀请码是给人抄的，抄成小写不该失效：" + lower.body);

    const hyphenated = await register(
      "i_join_hyphen",
      invitation.code.match(/.{4}/g).join("-"),
    );
    assert.equal(hyphenated.statusCode, 201, "每四位加连字符是最常见的抄写习惯：" + hyphenated.body);

    const row = await codeRow(invitation.code);
    assert.equal(row.usedCount, 2, "两次成功都要记账");
    assert.equal(row.remaining, 1);
  });

  test("过期码与作废码都注册不了", async () => {
    await setSettingsOk({ "registration.mode": "invitation" });

    await insertExpiredCode();
    const expired = await register("i_join_expired", EXPIRED_CODE);
    assert.equal(expired.statusCode, 422, "过期码不该还能放人进来");
    assert.ok(expired.body.includes("无效或已用完"), expired.body);

    const revoked = await createCode({ note: "i 作废后用" });
    await write("i_admin", "DELETE", "/api/admin/invitations/" + revoked.id);
    const revokedTry = await register("i_join_revoked", revoked.code);
    assert.equal(revokedTry.statusCode, 422);
    assert.ok(revokedTry.body.includes("无效或已用完"), revokedTry.body);
  });

  test("建号失败要退名额：用户名撞车 409，码没有被吃掉", async () => {
    await setSettingsOk({ "registration.mode": "invitation" });
    const invitation = await createCode({ maxUses: 1, note: "i 退名额" });

    // 拿一个已存在的用户名注册：码校验通过、插入必然失败 —— 这正是「退名额」要覆盖的路径。
    const clash = await register("i_admin", invitation.code);
    assert.equal(clash.statusCode, 409, "用户名被占用是冲突（409）：" + clash.body);
    assert.ok(clash.body.includes("用户名"), clash.body);

    const row = await codeRow(invitation.code);
    assert.equal(row.usedCount, 0, "号没建成就不能白吃名额");
    assert.equal(row.status, "active", "名额退回来之后这张码应该还能用");
    assert.equal(row.remaining, 1);
  });
});
