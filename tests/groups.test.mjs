import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";

/**
 * 权限组的集成测试。
 *
 * **为什么要它**：权限组把「谁能做什么」从硬编码的角色判断里搬了出来 ——
 * 判定点分散在治理台、后台、条目编辑三处，任何一处漏读组权限，
 * 用户看到的就是「我明明被加进组了却没有那个按钮」。
 * 这种漏读不会报错，只会静默失效，只能靠「加组 → 能用 → 移出 → 不能用」的往返断言盯住。
 *
 * **为什么自己建组而不是用内置组**：内置组就是四个角色，改它们会让别的测试文件与真实站点一起变。
 * 这里只建 g- 前缀的临时组，并在 after 里删掉。
 */

const PASSWORD = "test-password-12345";
const GROUP_SLUG = "g-tags";

const accounts = [
  { handle: "g_admin", role: "admin", trust: 3, id: "" },
  { handle: "g_member", role: "member", trust: 0, id: "" },
];

let app;
const jars = new Map();
const csrfTokens = new Map();

function cookiesOf(handle) {
  const jar = jars.get(handle);
  assert.ok(jar, "没有 " + handle + " 的会话");
  return jar;
}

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

async function cleanup() {
  const uid = "(select id from users where handle like 'g\\_%')";
  await db.execute(sql.raw("delete from permission_group_members where user_id in " + uid));
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(sql.raw("delete from permission_group_members where group_id in (select id from permission_groups where slug like 'g-%')"));
  await db.execute(sql.raw("delete from permission_groups where slug like 'g-%'"));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 'g\\_%'"
  ));
}

function idOf(handle) {
  const account = accounts.find((item) => item.handle === handle);
  assert.ok(account, "没有 " + handle + " 这个测试账号");
  return account.id;
}

async function listGroups(handle = "g_admin") {
  const res = await read(handle, "/api/admin/groups");
  assert.equal(res.statusCode, 200, res.body);
  return JSON.parse(res.body);
}

async function groupBySlug(slug) {
  const payload = await listGroups();
  const found = payload.groups.find((group) => group.slug === slug);
  assert.ok(found, "权限组列表里没有 " + slug);
  return found;
}

async function createGroup(payload) {
  return write("g_admin", "POST", "/api/admin/groups", payload);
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

describe("权限组：建与改", () => {
  test("普通成员读不到权限组目录", async () => {
    const res = await read("g_member", "/api/admin/groups");
    assert.equal(res.statusCode, 403, res.body);
  });

  test("建组时未知权限键是 422", async () => {
    const res = await createGroup({
      slug: "g-bad",
      name: "写错的组",
      permissions: ["admin:settings", "admin:nope"],
    });
    assert.equal(res.statusCode, 422, res.body);
    assert.equal(JSON.parse(res.body).error.fieldErrors[0].message, "admin:nope");
  });

  test("建出来的组带着权限目录，权限目录带分组", async () => {
    const res = await createGroup({
      slug: GROUP_SLUG,
      name: "标签小分队",
      description: "只负责整理标签",
      permissions: ["admin:tags"],
    });
    assert.equal(res.statusCode, 200, res.body);

    const group = await groupBySlug(GROUP_SLUG);
    assert.deepEqual(group.permissions, ["admin:tags"]);
    assert.equal(group.isBuiltin, false);

    const payload = await listGroups();
    const tags = payload.permissions.find((item) => item.key === "admin:tags");
    assert.ok(tags, "权限目录里要有 admin:tags");
    assert.equal(tags.category, "后台");
  });

  test("标识重名是 409", async () => {
    const res = await createGroup({ slug: GROUP_SLUG, name: "另一个标签组" });
    assert.equal(res.statusCode, 409, res.body);
  });

  test("成员是整体替换的，塞不存在的成员是 422", async () => {
    const group = await groupBySlug(GROUP_SLUG);

    const added = await write("g_admin", "PUT", "/api/admin/groups/" + group.id + "/members", {
      userIds: [idOf("g_member")],
    });
    assert.equal(added.statusCode, 200, added.body);
    assert.equal(JSON.parse(added.body).members.length, 1);
    assert.equal(JSON.parse(added.body).members[0].handle, "g_member");

    const replaced = await write("g_admin", "PUT", "/api/admin/groups/" + group.id + "/members", {
      userIds: [],
    });
    assert.equal(replaced.statusCode, 200, replaced.body);
    assert.equal(JSON.parse(replaced.body).members.length, 0);

    const bogus = await write("g_admin", "PUT", "/api/admin/groups/" + group.id + "/members", {
      userIds: ["00000000-0000-0000-0000-000000000000"],
    });
    assert.equal(bogus.statusCode, 422, bogus.body);
  });
});

describe("权限组：立刻生效", () => {
  test("加进组就能用后台接口，移出组立刻不能", async () => {
    const group = await groupBySlug(GROUP_SLUG);

    const before = await read("g_member", "/api/admin/tags");
    assert.equal(before.statusCode, 403, before.body);

    await write("g_admin", "PUT", "/api/admin/groups/" + group.id + "/members", {
      userIds: [idOf("g_member")],
    });
    const inside = await read("g_member", "/api/admin/tags");
    assert.equal(inside.statusCode, 200, inside.body);

    await write("g_admin", "PUT", "/api/admin/groups/" + group.id + "/members", {
      userIds: [],
    });
    const outside = await read("g_member", "/api/admin/tags");
    assert.equal(outside.statusCode, 403, outside.body);
  });

  test("删掉组之后权限跟着消失", async () => {
    const created = await createGroup({ slug: "g-temp", name: "临时组", permissions: ["admin:tags"] });
    assert.equal(created.statusCode, 200, created.body);
    const group = await groupBySlug("g-temp");

    await write("g_admin", "PUT", "/api/admin/groups/" + group.id + "/members", {
      userIds: [idOf("g_member")],
    });
    assert.equal((await read("g_member", "/api/admin/tags")).statusCode, 200);

    const removed = await write("g_admin", "DELETE", "/api/admin/groups/" + group.id);
    assert.equal(removed.statusCode, 200, removed.body);

    assert.equal((await read("g_member", "/api/admin/tags")).statusCode, 403);
    const payload = await listGroups();
    assert.ok(!payload.groups.some((item) => item.slug === "g-temp"), "删掉的组不该还在列表里");
  });
});

describe("权限组：内置组", () => {
  test("内置组不能删", async () => {
    const builtin = await groupBySlug("member");
    assert.equal(builtin.isBuiltin, true);
    const res = await write("g_admin", "DELETE", "/api/admin/groups/" + builtin.id);
    assert.equal(res.statusCode, 403, res.body);
  });

  test("内置组的标识不能改，但名字可以", async () => {
    const builtin = await groupBySlug("veteran");

    const slugRes = await write("g_admin", "PATCH", "/api/admin/groups/" + builtin.id, {
      slug: "g-renamed",
    });
    assert.equal(slugRes.statusCode, 422, slugRes.body);

    const nameRes = await write("g_admin", "PATCH", "/api/admin/groups/" + builtin.id, {
      name: builtin.name,
    });
    assert.equal(nameRes.statusCode, 200, nameRes.body);
  });

  test("管理员组不能摘掉权限管理", async () => {
    const adminGroup = await groupBySlug("admin");
    const res = await write("g_admin", "PATCH", "/api/admin/groups/" + adminGroup.id, {
      permissions: ["admin:tags"],
    });
    assert.equal(res.statusCode, 422, res.body);
  });
});
