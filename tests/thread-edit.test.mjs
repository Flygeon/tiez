import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { SESSION_COOKIE } from "../apps/api/src/lib/session.ts";
import { buildServer } from "../apps/api/src/server.ts";

// 主题编辑接口（PATCH /api/threads/:id）的端到端测试。
//
// 这里覆盖的是「改标题 / 改标签」这条路径上的可见行为与副作用：
//   - 标题落库、titleTokens 跟着重算（用 /api/search 验证）
//   - 标签是整组替换而不是追加，usage_count 随之增减
//   - tags: [] 清空标签
//   - 校验边界（空 body / 过短标题 / 换行 / 超过站点上限的标签数）
//   - 权限（非作者 403、未登录被 CSRF 栅栏挡下、维护者改别人的主题写审计）
//
// 账号全部用 drizzle 直接插入，handle 统一 e_ 前缀，after 里按前缀软删 + 改名，
// 避免动到 seed 数据，也避免反复登录把 5 次/分钟的限流额度打满。

const PASSWORD = "test-password-12345";

// 主题正文：清洗后仍需满足最小长度，这里用一段稳定的中文段落。
const THREAD_BODY = "这是一段用于验证主题编辑行为的正文内容，长度足够通过服务端的正文长度校验。";

const accounts = [
  { handle: "e_author", displayName: "E 作者", role: "member", trustLevel: 1 },
  { handle: "e_other", displayName: "E 路人", role: "member", trustLevel: 1 },
  { handle: "e_mod", displayName: "E 维护者", role: "moderator", trustLevel: 3 },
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

/** 带会话与 CSRF 令牌的写请求。 */
async function write(handle, method, url, payload) {
  const { jar, token } = clientFor(handle);
  return app.inject({
    method,
    url,
    payload,
    headers: { cookie: cookieHeader(jar), "x-csrf-token": token },
  });
}

/** 读请求：handle 为 null 时按匿名访问。 */
async function read(handle, url) {
  if (handle === null) return app.inject({ method: "GET", url });
  const { jar } = clientFor(handle);
  return app.inject({ method: "GET", url, headers: { cookie: cookieHeader(jar) } });
}

async function rows(query) {
  const result = await db.execute(sql.raw(query));
  return result.rows;
}

async function cleanup() {
  const owned = "(select id from users where left(handle, 2) = 'e_')";
  // 先清引用表，再清内容表；顺序反过来会被外键挡住。
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + owned));
  await db.execute(sql.raw("delete from notifications where user_id in " + owned));
  await db.execute(sql.raw("delete from reactions where user_id in " + owned));
  await db.execute(sql.raw("delete from subscriptions where user_id in " + owned));
  await db.execute(sql.raw("delete from reports where reporter_id in " + owned));
  await db.execute(sql.raw("delete from posts where author_id in " + owned));
  await db.execute(sql.raw("delete from threads where author_id in " + owned));
  // 标签靠关系表增减计数；关系行随主题级联删掉后，只删「确实没人再用」的测试标签，
  // 免得把别的用例的计数基线搞脏。
  await db.execute(
    sql.raw(
      "delete from tags where slug in ('alpha', 'beta', 'gamma') " +
        "and not exists (select 1 from thread_tags tt where tt.tag_id = tags.id)",
    ),
  );
  // 用户不能物理删除（posts.author_id 是 restrict，audit_logs 上还有触发器），
  // 所以软删并改名。handle 是 varchar(32)，只能拼 uuid 前 16 位，拼满 36 位会报 22001。
  await db.execute(
    sql.raw(
      "update users set status = 'deleted', " +
        "handle = 'gone_' || substr(id::text, 1, 16), " +
        "display_name = 'gone_' || substr(id::text, 1, 16), " +
        "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
        "where left(handle, 2) = 'e_'",
    ),
  );
}

before(async () => {
  assert.equal(await pingDb(), true, "数据库连不上");
  app = await buildServer();
  await app.ready();

  await cleanup();

  const board = (
    await db.insert(boards).values({
      slug: "general",
      name: "综合讨论",
      description: "默认板块",
    }).onConflictDoNothing().returning({ id: boards.id })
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

// --- 辅助查询 -------------------------------------------------------------

async function tagUsage(slugs) {
  const list = slugs.map((slug) => "'" + slug + "'").join(", ");
  const found = await rows("select slug, usage_count from tags where slug in (" + list + ")");
  const map = new Map();
  for (const row of found) map.set(row.slug, row.usage_count);
  return map;
}

async function threadTagSlugs(threadId) {
  const found = await rows(
    "select t.slug from thread_tags tt join tags t on t.id = tt.tag_id " +
      "where tt.thread_id = '" + threadId + "' order by t.slug",
  );
  return found.map((row) => row.slug);
}

async function threadTagCount(threadId) {
  const found = await rows(
    "select count(*)::int as n from thread_tags where thread_id = '" + threadId + "'",
  );
  return found[0].n;
}

async function auditCount(action, targetId) {
  const found = await rows(
    "select count(*)::int as n from audit_logs where action = '" + action + "' " +
      "and target_id = '" + targetId + "'",
  );
  return found[0].n;
}

/** 站点设置的标签上限；读不到就退回默认值 4。 */
async function tagLimit() {
  const found = await rows(
    "select value from site_settings where key = 'content.maxTagsPerThread'",
  );
  return Number(found[0]?.value ?? 4);
}

async function createThread(handle, { title, tags = [] }) {
  const res = await write(handle, "POST", "/api/threads", {
    boardId,
    title,
    bodyHtml: "<p>" + THREAD_BODY + "</p>",
    tags,
  });
  assert.equal(res.statusCode, 201, "建主题失败：" + res.body);
  return JSON.parse(res.body).threadId;
}

// --- 用例 -----------------------------------------------------------------

describe("PATCH /api/threads/:id 改标题", () => {
  test("作者改标题成功，详情与检索都跟着变", async () => {
    const threadId = await createThread("e_author", { title: "e_edit_before_rename" });

    const res = await write("e_author", "PATCH", "/api/threads/" + threadId, {
      title: "zebraviolet 改名之后的新标题",
    });
    assert.equal(res.statusCode, 200, res.body);
    const payload = JSON.parse(res.body);
    assert.equal(payload.id, threadId);
    assert.equal(payload.title, "zebraviolet 改名之后的新标题");
    assert.ok(Array.isArray(payload.tags), "响应里应带完整标签列表");

    const detail = await read("e_author", "/api/threads/" + threadId);
    assert.equal(detail.statusCode, 200, detail.body);
    assert.equal(JSON.parse(detail.body).thread.title, "zebraviolet 改名之后的新标题");

    // titleTokens 若没跟着重算，旧词还能搜到、新词搜不到。
    const search = await read(null, "/api/search?q=zebraviolet");
    assert.equal(search.statusCode, 200, search.body);
    const hits = JSON.parse(search.body).results;
    assert.ok(
      hits.some((item) => item.id === threadId),
      "改标题后应能按新标题里的词搜到该主题",
    );
  });

  test("标题过短、带换行都被拒", async () => {
    const threadId = await createThread("e_author", { title: "e_edit_title_bounds" });

    const short = await write("e_author", "PATCH", "/api/threads/" + threadId, { title: "abc" });
    assert.equal(short.statusCode, 422, short.body);

    const newline = await write("e_author", "PATCH", "/api/threads/" + threadId, {
      title: "abcd\n第二行",
    });
    assert.equal(newline.statusCode, 422, newline.body);

    const detail = await read("e_author", "/api/threads/" + threadId);
    assert.equal(JSON.parse(detail.body).thread.title, "e_edit_title_bounds", "被拒的请求不该改到标题");
  });
});

describe("PATCH /api/threads/:id 改标签", () => {
  test("标签整组替换，usageCount 跟着增减", async () => {
    const threadId = await createThread("e_author", {
      title: "e_edit_tags_thread",
      tags: ["alpha", "beta"],
    });
    assert.deepEqual(await threadTagSlugs(threadId), ["alpha", "beta"]);

    const before = await tagUsage(["alpha", "beta", "gamma"]);

    const res = await write("e_author", "PATCH", "/api/threads/" + threadId, {
      tags: ["beta", "gamma"],
    });
    assert.equal(res.statusCode, 200, res.body);
    const payload = JSON.parse(res.body);
    assert.deepEqual(payload.tags.map((tag) => tag.slug).sort(), ["beta", "gamma"]);

    // 是替换不是追加：alpha 必须消失。
    assert.deepEqual(await threadTagSlugs(threadId), ["beta", "gamma"]);

    const after = await tagUsage(["alpha", "beta", "gamma"]);
    assert.equal(after.get("beta"), before.get("beta"), "beta 保留，计数不该变");
    assert.equal(after.get("alpha"), (before.get("alpha") ?? 0) - 1, "alpha 被移除，计数应减一");
    assert.equal(after.get("gamma"), (before.get("gamma") ?? 0) + 1, "gamma 新挂上，计数应加一");
  });

  test("tags: [] 清空标签", async () => {
    const threadId = await createThread("e_author", {
      title: "e_edit_clear_tags",
      tags: ["alpha"],
    });
    assert.equal(await threadTagCount(threadId), 1);

    const res = await write("e_author", "PATCH", "/api/threads/" + threadId, { tags: [] });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(JSON.parse(res.body).tags, []);
    assert.equal(await threadTagCount(threadId), 0);
  });

  test("标签数量超过站点上限被拒", async () => {
    const threadId = await createThread("e_author", { title: "e_edit_too_many_tags" });
    const limit = await tagLimit();
    const tags = Array.from({ length: limit + 1 }, (_, index) => "e-over-" + index);

    const res = await write("e_author", "PATCH", "/api/threads/" + threadId, { tags });
    assert.equal(res.statusCode, 422, res.body);
    assert.equal(await threadTagCount(threadId), 0);
  });

  test("空 body 被拒（没有要修改的内容）", async () => {
    const threadId = await createThread("e_author", { title: "e_edit_empty_body" });

    const res = await write("e_author", "PATCH", "/api/threads/" + threadId, {});
    assert.equal(res.statusCode, 422, res.body);

    /**
     * patchThreadSchema 的 refine 挂在对象上，issue 的 path 是空数组。
     * 错误处理层原本只收 path[0] 为字符串的 issue，这条提示会被丢掉、退化成
     * 兜底的「提交的内容不合法」；现在空 path 的 issue 也取 message，
     * 所以用户看到的是具体原因。这条断言就是在锁这个行为。
     */
    const message = JSON.parse(res.body).error.message;
    assert.equal(message, "没有要修改的内容", "对象级 refine 的提示语又被错误处理层丢掉了");
  });
});

describe("PATCH /api/threads/:id 权限", () => {
  test("非作者改别人的主题 403", async () => {
    const threadId = await createThread("e_author", { title: "e_edit_permission" });

    const res = await write("e_other", "PATCH", "/api/threads/" + threadId, {
      title: "e_other 试图改标题",
    });
    assert.equal(res.statusCode, 403, res.body);
    assert.match(JSON.parse(res.body).error.message, /只有作者或维护者可以改主题/);
  });

  test("未登录的写请求先被 CSRF 栅栏挡下", async () => {
    const threadId = await createThread("e_author", { title: "e_edit_anonymous" });

    // 不带 cookie、不带 x-csrf-token，和现有测试一致：栅栏先于鉴权，返回 403。
    const res = await app.inject({
      method: "PATCH",
      url: "/api/threads/" + threadId,
      payload: { title: "匿名改标题" },
    });
    assert.equal(res.statusCode, 403, res.body);
  });

  test("维护者改别人的主题成功并写一条审计，作者自己改不写", async () => {
    const threadId = await createThread("e_author", { title: "e_edit_moderated" });
    assert.equal(await auditCount("thread.update", threadId), 0);

    const byModerator = await write("e_mod", "PATCH", "/api/threads/" + threadId, {
      title: "e_mod 改过的标题",
    });
    assert.equal(byModerator.statusCode, 200, byModerator.body);
    assert.equal(JSON.parse(byModerator.body).title, "e_mod 改过的标题");
    assert.equal(await auditCount("thread.update", threadId), 1, "维护者改别人的主题应写审计");

    const byAuthor = await write("e_author", "PATCH", "/api/threads/" + threadId, {
      title: "e_author 自己改回来",
    });
    assert.equal(byAuthor.statusCode, 200, byAuthor.body);
    assert.equal(await auditCount("thread.update", threadId), 1, "作者改自己的主题不该再写审计");
  });
});

describe("PATCH /api/threads/:id 不存在的主题", () => {
  test("随便一个 uuid 返回 404", async () => {
    const res = await write("e_author", "PATCH", "/api/threads/00000000-0000-0000-0000-000000000000", {
      title: "e_edit_ghost_thread",
    });
    assert.equal(res.statusCode, 404, res.body);
    assert.match(JSON.parse(res.body).error.message, /主题不存在/);
  });
});
