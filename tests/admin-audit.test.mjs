import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";

/**
 * 审计日志的保留与清理。
 *
 * **为什么要它**：清理是一次真正的 DELETE，而 audit_logs 上有触发器禁止删除 ——
 * 唯一被允许的路径是「在一个设了 tiez.audit_purge = 'on' 的事务里删」。
 * 这条闸门如果哪天被摘掉，整套留痕就只是一种建议；
 * 而如果清理本身写错（算错 cutoff），删掉的就是还在追诉期内的记录，
 * 且没有任何东西会提醒你删多了。
 *
 * **为什么造数据只能 INSERT**：audit_logs 的触发器对 UPDATE / DELETE 一律拒绝，
 * 想造一条「400 天前」的记录，只能插入时就把 created_at 写成过去。
 *
 * **为什么清理测试会删掉全库的旧记录**：prune 按 cutoff 删，不区分是谁写的。
 * 测试库里除了本文件造的旧行，别的行都是刚写的，所以它们不受影响。
 */

const PASSWORD = "test-password-12345";

const accounts = [
  { handle: "a_admin", role: "admin", trust: 3, id: "" },
  { handle: "a_mod", role: "moderator", trust: 3, id: "" },
  { handle: "a_member", role: "member", trust: 0, id: "" },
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

/** 插一条审计记录并返回它的 id。action 由调用方给，方便断言时精确定位。 */
async function insertAudit(action, age) {
  const rows = await db.execute(sql`
    insert into audit_logs (action, target_type, target_id, created_at)
    values (${action}, ${"test"}, ${"00000000-0000-0000-0000-000000000000"}::uuid, now() - ${age}::interval)
    returning id
  `);
  return rows.rows[0].id;
}

/**
 * 断言这次操作被 audit_logs 的触发器挡下。
 *
 * drizzle 会把数据库原始报错包成 "Failed query: ..."，原始文案在 cause 里，
 * 所以两处都要看 —— 只看外层的话，assert 会退化成「反正报错了就算过」。
 */
async function assertBlockedByTrigger(operation) {
  let caught = null;
  try {
    await operation();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, "这条操作必须被触发器拒绝，但它成功了");
  const text = String(caught.message) + " " + String(caught.cause?.message ?? "");
  assert.match(text, /只允许插入/, "拒绝理由要指向「只允许插入」：" + text);
}

/**
 * 清场。
 *
 * 审计行本身不能直接 DELETE（触发器拦着），所以这里走唯一被允许的路：
 * 在一个 set local tiez.audit_purge = 'on' 的事务里删。
 * 只删本文件造的 action（都叫 test.*），不碰其他测试与真实数据。
 */
async function cleanup() {
  const uid = "(select id from users where handle like 'a\\_%')";
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local tiez.audit_purge = 'on'`);
    await tx.execute(sql`delete from audit_logs where action like 'test.%'`);
  });
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 'a\\_%'"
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
  await cleanup();
  await app.close();
  await closeDb();
});

describe("审计概览", () => {
  test("管理员能读到总数、可清理数与保留期", async () => {
    const res = await read("a_admin", "/api/admin/audit");
    assert.equal(res.statusCode, 200, res.body);
    const overview = JSON.parse(res.body);

    assert.equal(typeof overview.total, "number");
    assert.equal(typeof overview.purgeable, "number");
    assert.equal(overview.retentionDays, 180, "默认保留期是 180 天");
    assert.ok(overview.total >= 0);
    assert.ok(overview.purgeable <= overview.total, "可清理数不可能比总数还多");
    assert.equal(typeof overview.cutoff, "string");
    assert.ok(!Number.isNaN(Date.parse(overview.cutoff)), "cutoff 要是一个能解析的时间");

    // cutoff 就是「保留期之前」那条线：它必须比现在早 180 天左右。
    const days = (Date.now() - Date.parse(overview.cutoff)) / 86_400_000;
    assert.ok(days > 179.9 && days < 180.1, "cutoff 应该是 180 天前，实际：" + days);

    // oldest 可能是 null（库里一条记录都没有），但类型要说得清。
    assert.ok(overview.oldest === null || typeof overview.oldest === "string");
    if (overview.total > 0) assert.ok(overview.oldest, "有条数就必须有最早时间");
  });

  test("匿名 401，普通成员与维护者 403", async () => {
    const anonymous = await read(null, "/api/admin/audit");
    assert.equal(anonymous.statusCode, 401);

    const member = await read("a_member", "/api/admin/audit");
    assert.equal(member.statusCode, 403, "普通成员不该看到审计日志");

    const moderator = await read("a_mod", "/api/admin/audit");
    assert.equal(moderator.statusCode, 403, "维护者也不该看到审计日志");

    const memberPrune = await write("a_member", "POST", "/api/admin/audit/prune");
    assert.equal(memberPrune.statusCode, 403);
    const moderatorPrune = await write("a_mod", "POST", "/api/admin/audit/prune");
    assert.equal(moderatorPrune.statusCode, 403);
  });

  test("只授了 admin:users 的成员仍然进不来", async () => {
    const member = accounts.find((account) => account.handle === "a_member");

    const granted = await write("a_admin", "PUT", "/api/admin/privileges/" + member.id, {
      grants: ["admin:users"],
    });
    assert.equal(granted.statusCode, 200, granted.body);

    // 先把「这把钥匙确实有效」证一下，否则下面的 403 可能只是钥匙坏了。
    const users1 = await read("a_member", "/api/admin/users");
    assert.equal(users1.statusCode, 200, "被授予 admin:users 后应能看成员列表");

    // 审计这条路径故意不登记权限键：能禁言不等于能抹掉禁言记录。
    const audit = await read("a_member", "/api/admin/audit");
    assert.equal(audit.statusCode, 403, "admin:users 不该顺带能看审计日志");
    assert.ok(audit.body.includes("管理员"), "拒绝理由要指向「只有管理员」：" + audit.body);

    const prune = await write("a_member", "POST", "/api/admin/audit/prune");
    assert.equal(prune.statusCode, 403, "更不能清理审计日志");

    const revoked = await write("a_admin", "PUT", "/api/admin/privileges/" + member.id, {
      grants: [],
    });
    assert.equal(revoked.statusCode, 200);
  });
});

describe("审计清理", () => {
  test("只删早于保留期的行，并给自己留一条记录", async () => {
    const oldId = await insertAudit("test.old", "400 days");
    const freshId = await insertAudit("test.fresh", "0 seconds");

    const before = JSON.parse((await read("a_admin", "/api/admin/audit")).body);
    assert.ok(before.purgeable >= 1, "插了一条 400 天前的记录，可清理数至少要 +1");
    assert.ok(before.total >= 2);

    const res = await write("a_admin", "POST", "/api/admin/audit/prune");
    assert.equal(res.statusCode, 200, res.body);
    const result = JSON.parse(res.body);
    assert.ok(result.deleted >= 1, "至少删掉了刚才那条 400 天前的记录");
    assert.equal(typeof result.cutoff, "string");

    const oldRows = await db.execute(sql`select 1 from audit_logs where id = ${oldId}`);
    assert.equal(oldRows.rows.length, 0, "早于保留期的记录应被删掉");

    const freshRows = await db.execute(sql`select 1 from audit_logs where id = ${freshId}`);
    assert.equal(freshRows.rows.length, 1, "还在保留期内的记录一条都不能少");

    // 清理本身也要留痕：一次不留痕的清理，事后无法解释「记录去哪了」。
    const pruneRows = await db.execute(sql`
      select actor_id, target_type, before, after from audit_logs
      where action = 'audit.prune'
      order by id desc limit 1
    `);
    assert.equal(pruneRows.rows.length, 1, "清理必须写一条 audit.prune");
    const row = pruneRows.rows[0];
    assert.equal(row.actor_id, accounts[0].id, "要记下是谁清的");
    assert.equal(row.target_type, "audit");
    assert.ok(Number(row.after.deleted) >= result.deleted, "after 里要写下删了多少条");
    assert.ok(row.before.retentionDays, "before 里要留下当时的保留期，否则无法复算 cutoff");

    // 清完之后可清理数归零 —— 否则说明 cutoff 算错了，同一批记录删不干净。
    const afterOverview = JSON.parse((await read("a_admin", "/api/admin/audit")).body);
    assert.equal(afterOverview.purgeable, 0, "刚清完不该还有可清理的记录");
    assert.equal(afterOverview.total, before.total - result.deleted + 1);
  });

  test("闸门仍然在：不走清理事务的 DELETE 会被数据库拒绝", async () => {
    const guardId = await insertAudit("test.guard", "0 seconds");

    await assertBlockedByTrigger(() => db.execute(sql`delete from audit_logs where id = ${guardId}`));

    const rows = await db.execute(sql`select 1 from audit_logs where id = ${guardId}`);
    assert.equal(rows.rows.length, 1, "被拒绝之后那行必须还在");

    // UPDATE 同样是禁区：改掉 created_at 等于把一条记录从保留期里挪出来。
    await assertBlockedByTrigger(() =>
      db.execute(sql`update audit_logs set action = 'test.tampered' where id = ${guardId}`),
    );
  });
});
