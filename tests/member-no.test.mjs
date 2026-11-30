import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";

/** 会员编号 UID：句柄可改、uuid 随机，编号是唯一可念的稳定标识，注销后不回收。 */

const PREFIX = "uid_";
const PASSWORD = "test-password-12345";

/** @type {Record<string, { handle: string, role: string, id: string }>} */
const accounts = {
  admin: { handle: PREFIX + "admin", role: "admin", id: "" },
  first: { handle: PREFIX + "first", role: "member", id: "" },
  second: { handle: PREFIX + "second", role: "member", id: "" },
  // 只在「注销不回收」那条用例里落地：它要排在被注销的账号之后。
  third: { handle: PREFIX + "third", role: "member", id: "" },
};

let app;
const jars = new Map();

async function cleanup() {
  // posts.author_id 是 restrict，先把内容清掉再动账号。
  const uid = "(select id from users where left(handle, " + PREFIX.length + ") = '" + PREFIX + "')";
  await db.execute(sql.raw("delete from posts where author_id in " + uid));
  await db.execute(sql.raw("delete from threads where author_id in " + uid));
  await db.execute(sql.raw("delete from sessions where user_id in " + uid));
  // 编号一旦发出不回收，测试号也一样：只改状态腾出 handle/email，不删行。
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where left(handle, " + PREFIX.length + ") = '" + PREFIX + "'",
  ));
}

async function insertAccount(key, overrides = {}) {
  const account = accounts[key];
  const [row] = await db
    .insert(users)
    .values({
      handle: account.handle,
      displayName: account.handle,
      email: account.handle + "@test.invalid",
      passwordHash: await hashPassword(PASSWORD),
      role: account.role,
      ...overrides,
    })
    .returning({ id: users.id, memberNo: users.memberNo });
  account.id = row.id;
  return row.memberNo;
}

async function login(key) {
  const account = accounts[key];
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { identifier: account.handle, password: PASSWORD },
  });
  assert.equal(res.statusCode, 200, account.handle + " 登录失败");
  const jar = {};
  for (const cookie of res.cookies) jar[cookie.name] = cookie.value;
  jars.set(key, jar);
}

before(async () => {
  const reachable = await pingDb();
  assert.ok(reachable, "测试需要数据库；请先 npm run db:migrate");

  app = await buildServer();
  await app.ready();
  await cleanup();
  // 后台成员列表要管理员身份，先建 admin；本文件不假设具体编号，只断言从 1 起递增。
  await insertAccount("admin");
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("会员编号", () => {
  test("新账号按注册顺序递增且连续", async () => {
    const first = await insertAccount("first");
    const second = await insertAccount("second");

    assert.ok(Number.isInteger(first), "编号要是整数，拿到的是 " + typeof first);
    // 不断言从 1 起：已有账号的库编号必须接在后面，起始值由迁移的 setval 保证。
    assert.ok(first >= 1, "编号是正整数，不能是 " + first);
    assert.equal(second, first + 1, "两个挨着注册的账号编号必须连续");
  });

  test("同一批插入的账号编号也不重复", async () => {
    // 一条 insert 多行时 identity 逐行分配，这里确认不会把同一个号发给两个人。
    const rows = await db
      .insert(users)
      .values([
        {
          handle: PREFIX + "batch_a",
          displayName: "batch_a",
          email: PREFIX + "batch_a@test.invalid",
          role: "member",
        },
        {
          handle: PREFIX + "batch_b",
          displayName: "batch_b",
          email: PREFIX + "batch_b@test.invalid",
          role: "member",
        },
      ])
      .returning({ memberNo: users.memberNo, handle: users.handle });

    const numbers = rows.map((row) => row.memberNo);
    assert.equal(new Set(numbers).size, numbers.length, "批量插入不能发出重复编号");
    assert.deepEqual([...numbers].sort((a, b) => a - b), numbers, "同一批的编号要按插入顺序递增");
  });

  test("注销不回收编号", async () => {
    const second = accounts.second;
    const before = await db
      .select({ memberNo: users.memberNo })
      .from(users)
      .where(sql`${users.id} = ${second.id}`);
    const originalNo = before[0].memberNo;

    await db.execute(sql`update ${users} set status = 'deleted' where ${users.id} = ${second.id}`);

    const third = await insertAccount("third");
    assert.ok(third > originalNo, "新人必须排在被注销的账号后面，不能顶替它的号");
  });

  test("公开资料带得出编号", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/users/" + accounts.first.handle,
    });
    assert.equal(res.statusCode, 200, "读公开资料失败：" + res.body);
    const payload = JSON.parse(res.body);
    assert.equal(typeof payload.memberNo, "number", "公开资料要带编号");
    assert.ok(payload.memberNo >= 1);
    // 邮箱与 uuid 仍然不能出现在公开资料里 —— 加字段不等于放开白名单。
    assert.equal(payload.email, undefined, "公开资料不能带邮箱");
    assert.equal(payload.id, undefined, "公开资料不能带内部 uuid");
  });

  test("后台成员列表带得出编号", async () => {
    await login("admin");
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/users?q=" + PREFIX + "first",
      cookies: jars.get("admin"),
    });
    assert.equal(res.statusCode, 200, "读成员列表失败：" + res.body);
    const row = JSON.parse(res.body).users.find((item) => item.handle === accounts.first.handle);
    assert.ok(row, "按 handle 搜不到刚建的账号");
    assert.equal(typeof row.memberNo, "number", "后台列表要带编号");
  });
});
