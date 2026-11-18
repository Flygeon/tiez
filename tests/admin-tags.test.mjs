import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { SESSION_COOKIE } from "../apps/api/src/lib/session.ts";
import { buildServer } from "../apps/api/src/server.ts";

// 后台标签管理（列表 / 改名 / 合并）与删板块的端到端测试。
//
// 覆盖：
//   - GET /api/admin/tags 的结构、排序、?q= 过滤，以及三种身份（admin / 普通成员 /
//     只授 admin:tags 的成员）的差别 —— 最后一种还要证明权限是分开的：
//     能看标签，但进不了 /api/admin/settings
//   - PATCH /api/admin/tags/:id 改名落库、撞唯一索引 409、不存在 404、空 body 422
//   - POST /api/admin/tags/:id/merge 真正交接关系行、删掉 source、按关系表重算
//     target 的 usage_count，并覆盖自身合并 422 / 不存在 404 / 未授权 403
//   - DELETE /api/admin/boards/:id 空板块可删、有主题被拒、不存在 404、无权限 403
//
// 账号用 drizzle 直接插入，handle 统一 g_ 前缀，after 里按前缀清理：
// 用户软删并改名（posts.author_id 是 restrict、audit_logs 有触发器，硬删不掉）。

const PASSWORD = "test-password-12345";
const THREAD_BODY = "这是一段用于验证后台标签与板块管理的正文内容，长度足够通过服务端的正文长度校验。";

const accounts = [
  { handle: "g_admin", displayName: "G 管理员", role: "admin", trustLevel: 3 },
  { handle: "g_member", displayName: "G 普通成员", role: "member", trustLevel: 0 },
  { handle: "g_granted", displayName: "G 授权成员", role: "member", trustLevel: 0 },
  { handle: "g_author", displayName: "G 作者", role: "member", trustLevel: 0 },
];

/** @type {import("fastify").FastifyInstance} */
let app;
let boardId;
const clients = new Map();
const userIds = new Map();

function readCookies(response) {
  const raw = response.headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const jar = new Map();
  for (const entry of list) {
    const [pair] = entry.split(";");
    const index = pair.indexOf("=");
    if (index > 0) jar.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
  }
  return jar;
}

function cookieHeader(jar) {
  return [...jar.entries()].map(([name, value]) => name + "=" + value).join("; ");
}

async function login(handle) {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { identifier: handle, password: PASSWORD },
  });
  assert.equal(res.statusCode, 200, handle + " 登录失败：" + res.body);
  const jar = readCookies(res);
  assert.ok(jar.has(SESSION_COOKIE), handle + " 登录响应没有下发会话 cookie");

  const csrf = await app.inject({
    method: "GET",
    url: "/api/csrf-token",
    headers: { cookie: cookieHeader(jar) },
  });
  assert.equal(csrf.statusCode, 200, "取 CSRF 令牌失败：" + csrf.body);
  for (const [name, value] of readCookies(csrf)) jar.set(name, value);

  return { jar, token: JSON.parse(csrf.body).token };
}

function clientFor(handle) {
  const client = clients.get(handle);
  assert.ok(client, "账号 " + handle + " 尚未登录");
  return client;
}

async function write(handle, method, url, payload) {
  const { jar, token } = clientFor(handle);
  return app.inject({
    method,
    url,
    payload,
    headers: { cookie: cookieHeader(jar), "x-csrf-token": token },
  });
}

async function read(handle, url) {
  const { jar } = clientFor(handle);
  return app.inject({ method: "GET", url, headers: { cookie: cookieHeader(jar) } });
}

async function rows(query) {
  const result = await db.execute(sql.raw(query));
  return result.rows;
}

async function cleanup() {
  const owned = "(select id from users where left(handle, 2) = 'g_')";
  await db.execute(
    sql.raw(
      "delete from admin_privilege_grants where user_id in " + owned + " or granted_by in " + owned,
    ),
  );
  await db.execute(sql.raw("delete from notifications where user_id in " + owned));
  await db.execute(sql.raw("delete from reactions where user_id in " + owned));
  await db.execute(sql.raw("delete from subscriptions where user_id in " + owned));
  await db.execute(sql.raw("delete from reports where reporter_id in " + owned));
  await db.execute(sql.raw("delete from posts where author_id in " + owned));
  await db.execute(sql.raw("delete from threads where author_id in " + owned));
  // 板块按 slug 前缀清；测试板块里若还留着别人的主题，外键 restrict 会挡住，所以放在主题之后。
  await db.execute(sql.raw("delete from boards where slug like 'g-test-%'"));
  // 标签只能删没人引用的，否则会把别的用例的计数基线弄脏。
  await db.execute(
    sql.raw(
      "delete from tags where slug like 'g-%' " +
        "and not exists (select 1 from thread_tags tt where tt.tag_id = tags.id)",
    ),
  );
  // 软删 + 改名：posts.author_id restrict、audit_logs 触发器都挡着物理删除。
  // handle 是 varchar(32)，只拼 uuid 前 16 位，拼满 36 位会报 22001。
  await db.execute(
    sql.raw(
      "update users set status = 'deleted', " +
        "handle = 'gone_' || substr(id::text, 1, 16), " +
        "display_name = 'gone_' || substr(id::text, 1, 16), " +
        "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
        "where left(handle, 2) = 'g_'",
    ),
  );
}

before(async () => {
  assert.equal(await pingDb(), true, "数据库连不上");
  app = await buildServer();
  await app.ready();

  await cleanup();

  const board = (
    await db
      .insert(boards)
      .values({ slug: "general", name: "综合讨论" })
      .onConflictDoNothing()
      .returning({ id: boards.id })
  )[0];
  boardId = board?.id ?? (await rows("select id from boards where slug = 'general'"))[0].id;

  const passwordHash = await hashPassword(PASSWORD);
  for (const account of accounts) {
    const inserted = await db
      .insert(users)
      .values({
        handle: account.handle,
        email: account.handle + "@test.invalid",
        displayName: account.displayName,
        passwordHash,
        role: account.role,
        trustLevel: account.trustLevel,
        status: "active",
      })
      .returning({ id: users.id });
    userIds.set(account.handle, inserted[0].id);
  }

  for (const account of accounts) {
    clients.set(account.handle, await login(account.handle));
  }
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

// --- 辅助 -----------------------------------------------------------------

async function createThread(handle, { title, tags = [], board = boardId }) {
  const res = await write(handle, "POST", "/api/threads", {
    boardId: board,
    title,
    bodyHtml: "<p>" + THREAD_BODY + "</p>",
    tags,
  });
  assert.equal(res.statusCode, 201, "建主题失败：" + res.body);
  return JSON.parse(res.body).threadId;
}

async function listTags(handle, query = "") {
  const res = await read(handle, "/api/admin/tags" + (query ? "?q=" + encodeURIComponent(query) : ""));
  assert.equal(res.statusCode, 200, res.body);
  return JSON.parse(res.body).tags;
}

async function tagBySlug(handle, slug) {
  const tags = await listTags(handle, slug);
  const found = tags.find((tag) => tag.slug === slug);
  assert.ok(found, "没有找到标签 " + slug + "，实际返回 " + JSON.stringify(tags.map((t) => t.slug)));
  return found;
}

async function tagRow(id) {
  const found = await rows("select id, slug, name, usage_count from tags where id = '" + id + "'");
  return found[0] ?? null;
}

async function relationCount(tagId) {
  const found = await rows(
    "select count(*)::int as n from thread_tags where tag_id = '" + tagId + "'",
  );
  return found[0].n;
}

async function threadTagSlugs(threadId) {
  const found = await rows(
    "select t.slug from thread_tags tt join tags t on t.id = tt.tag_id " +
      "where tt.thread_id = '" + threadId + "' order by t.slug",
  );
  return found.map((row) => row.slug);
}

async function auditCount(action, targetId) {
  const found = await rows(
    "select count(*)::int as n from audit_logs where action = '" + action + "' " +
      "and target_id = '" + targetId + "'",
  );
  return found[0].n;
}

async function boardIds(handle) {
  const res = await read(handle, "/api/admin/boards");
  assert.equal(res.statusCode, 200, res.body);
  const payload = JSON.parse(res.body);
  assert.ok(Array.isArray(payload.boards), "板块列表应形如 { boards: [...] }");
  return payload.boards.map((item) => item.id);
}

async function createBoard(handle, suffix) {
  const res = await write(handle, "POST", "/api/admin/boards", {
    slug: "g-test-" + suffix,
    name: "G 测试板块 " + suffix,
  });
  assert.equal(res.statusCode, 201, "建板块失败：" + res.body);
  return JSON.parse(res.body).id;
}

// --- 用例 -----------------------------------------------------------------

describe("GET /api/admin/tags", () => {
  test("管理员拿到 id/slug/name/usageCount，按 usageCount 倒序", async () => {
    const tags = await listTags("g_admin");
    assert.ok(tags.length > 0, "seed 里应有标签");
    for (const tag of tags) {
      assert.equal(typeof tag.id, "string");
      assert.equal(typeof tag.slug, "string");
      assert.equal(typeof tag.name, "string");
      assert.equal(typeof tag.usageCount, "number");
    }
    for (let index = 1; index < tags.length; index += 1) {
      assert.ok(
        tags[index - 1].usageCount >= tags[index].usageCount,
        "标签列表应按 usageCount 倒序",
      );
    }
  });

  test("普通成员 403", async () => {
    const res = await read("g_member", "/api/admin/tags");
    assert.equal(res.statusCode, 403, res.body);
  });

  test("只授 admin:tags 的成员能看标签，但进不了站点设置", async () => {
    // 授权走真实接口：admin 把 admin:tags 单独授给一个人。
    const grant = await write(
      "g_admin",
      "PUT",
      "/api/admin/privileges/" + userIds.get("g_granted"),
      { grants: ["admin:tags"] },
    );
    assert.equal(grant.statusCode, 200, "授权失败：" + grant.body);

    const tags = await read("g_granted", "/api/admin/tags");
    assert.equal(tags.statusCode, 200, "拿到 admin:tags 后应能看标签：" + tags.body);

    // admin:settings 没有授出去，必须还是 403 —— 证明权限是按条分开的。
    const settings = await read("g_granted", "/api/admin/settings");
    assert.equal(settings.statusCode, 403, settings.body);
  });

  test("?q= 命中刚造的标签", async () => {
    await createThread("g_author", {
      title: "g_searchable_tag_thread",
      tags: ["g-searchable"],
    });

    const hits = await listTags("g_admin", "g-searchable");
    assert.ok(
      hits.some((tag) => tag.slug === "g-searchable"),
      "按 slug 搜索应命中，实际：" + JSON.stringify(hits.map((tag) => tag.slug)),
    );
    for (const tag of hits) {
      assert.ok(
        tag.slug.includes("g-searchable") || tag.name.includes("g-searchable"),
        "过滤结果必须真的匹配查询词",
      );
    }
  });
});

describe("PATCH /api/admin/tags/:id 改名", () => {
  test("改名成功并落库", async () => {
    await createThread("g_author", { title: "g_rename_tag_thread", tags: ["g-rename-me"] });
    const tag = await tagBySlug("g_admin", "g-rename-me");

    const res = await write("g_admin", "PATCH", "/api/admin/tags/" + tag.id, {
      name: "g-renamed",
    });
    assert.equal(res.statusCode, 200, res.body);
    const payload = JSON.parse(res.body);
    assert.equal(payload.id, tag.id);
    assert.equal(payload.name, "g-renamed");
    assert.equal(payload.slug, "g-rename-me", "只改 name 时 slug 不该动");

    const stored = await tagRow(tag.id);
    assert.equal(stored.name, "g-renamed");
    assert.equal(await auditCount("tag.update", tag.id), 1, "改名应写一条 tag.update 审计");
  });

  test("slug 撞已有标签返回 409", async () => {
    await createThread("g_author", { title: "g_taken_tag_thread", tags: ["g-taken"] });
    const source = await tagBySlug("g_admin", "g-rename-me");

    const res = await write("g_admin", "PATCH", "/api/admin/tags/" + source.id, {
      slug: "g-taken",
    });
    assert.equal(res.statusCode, 409, res.body);
    assert.match(JSON.parse(res.body).error.message, /这个标签名已经被占用了/);

    const stored = await tagRow(source.id);
    assert.equal(stored.slug, "g-rename-me", "冲突时不该改到原行");
  });

  test("不存在的 id 404，空 body 422", async () => {
    const missing = await write(
      "g_admin",
      "PATCH",
      "/api/admin/tags/00000000-0000-0000-0000-000000000000",
      { name: "g-nothing" },
    );
    assert.equal(missing.statusCode, 404, missing.body);
    assert.match(JSON.parse(missing.body).error.message, /标签不存在/);

    const source = await tagBySlug("g_admin", "g-rename-me");
    const empty = await write("g_admin", "PATCH", "/api/admin/tags/" + source.id, {});
    assert.equal(empty.statusCode, 422, empty.body);
  });
});

describe("POST /api/admin/tags/:id/merge 合并", () => {
  test("关系行整体移交，source 消失，target 计数按关系表重算", async () => {
    const threadA = await createThread("g_author", {
      title: "g_merge_source_thread",
      tags: ["g-src"],
    });
    const threadB = await createThread("g_author", {
      title: "g_merge_target_thread",
      tags: ["g-dst"],
    });

    const source = await tagBySlug("g_admin", "g-src");
    const target = await tagBySlug("g_admin", "g-dst");
    assert.equal(await relationCount(source.id), 1);

    const res = await write("g_admin", "POST", "/api/admin/tags/" + source.id + "/merge", {
      targetId: target.id,
    });
    assert.equal(res.statusCode, 200, res.body);
    const payload = JSON.parse(res.body);
    assert.equal(payload.mergedThreads, 1, "source 只挂了一个主题");
    assert.equal(payload.target.id, target.id);
    assert.equal(payload.target.usageCount, await relationCount(target.id), "返回的计数要与关系表一致");

    // source 标签行被删掉，关系行也一并消失。
    assert.equal(await tagRow(source.id), null);
    assert.equal(await relationCount(source.id), 0);

    // 主题归属真的换了：threadA 现在挂 g-dst。
    assert.deepEqual(await threadTagSlugs(threadA), ["g-dst"]);
    assert.deepEqual(await threadTagSlugs(threadB), ["g-dst"]);

    const stored = await tagRow(target.id);
    assert.equal(
      stored.usage_count,
      await relationCount(target.id),
      "target 的 usage_count 必须等于关系表实际行数",
    );
    assert.equal(await auditCount("tag.merge", target.id), 1, "合并应写一条 tag.merge 审计");
  });

  test("合并到自己 422、source 不存在 404、普通成员 403", async () => {
    const target = await tagBySlug("g_admin", "g-dst");

    const self = await write("g_admin", "POST", "/api/admin/tags/" + target.id + "/merge", {
      targetId: target.id,
    });
    assert.equal(self.statusCode, 422, self.body);
    assert.match(JSON.parse(self.body).error.message, /不能把标签合并到自己/);

    const missing = await write(
      "g_admin",
      "POST",
      "/api/admin/tags/00000000-0000-0000-0000-000000000000/merge",
      { targetId: target.id },
    );
    assert.equal(missing.statusCode, 404, missing.body);

    const forbidden = await write(
      "g_member",
      "POST",
      "/api/admin/tags/" + target.id + "/merge",
      { targetId: target.id },
    );
    assert.equal(forbidden.statusCode, 403, forbidden.body);
  });
});

describe("DELETE /api/admin/boards/:id 删板块", () => {
  test("空板块可删，并写一条 board.delete 审计", async () => {
    const id = await createBoard("g_admin", "empty");
    assert.ok((await boardIds("g_admin")).includes(id));

    const res = await write("g_admin", "DELETE", "/api/admin/boards/" + id);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(JSON.parse(res.body).id, id);
    assert.ok(!(await boardIds("g_admin")).includes(id), "删掉后列表里不该再有它");
    assert.equal(await auditCount("board.delete", id), 1, "删板块应写审计");
  });

  test("板块下还有主题时 422，板块仍在", async () => {
    const id = await createBoard("g_admin", "busy");
    await createThread("g_author", { title: "g_board_busy_thread", board: id });

    const res = await write("g_admin", "DELETE", "/api/admin/boards/" + id);
    assert.equal(res.statusCode, 422, res.body);
    assert.match(JSON.parse(res.body).error.message, /不能删除/);
    assert.ok((await boardIds("g_admin")).includes(id), "被拒后板块必须还在");
  });

  test("不存在的板块 404，没有 admin:boards 的成员 403", async () => {
    const missing = await write(
      "g_admin",
      "DELETE",
      "/api/admin/boards/00000000-0000-0000-0000-000000000000",
    );
    assert.equal(missing.statusCode, 404, missing.body);

    const id = await createBoard("g_admin", "denied");
    // g_granted 只有 admin:tags，删板块要 admin:boards。
    const forbidden = await write("g_granted", "DELETE", "/api/admin/boards/" + id);
    assert.equal(forbidden.statusCode, 403, forbidden.body);
    assert.ok((await boardIds("g_admin")).includes(id), "403 之后板块不该被删");
  });
});
