import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { createSession } from "../apps/api/src/lib/session.ts";
import { buildServer } from "../apps/api/src/server.ts";

/**
 * 权限矩阵的集成测试。
 *
 * **为什么要它**：权限判定错了不会报错，只会安静地放行 ——
 * 「moderator 不该能进 admin」这类边界，被重构破坏时没有任何征兆，
 * 直到有人真的拿到了不该有的权限。
 *
 * **为什么不复用种子数据**：种子里的账号密码是占位串、无法登录，
 * 而且换一个数据库就没有了。这里自建四个角色的账号，跑完清掉，
 * 让测试不依赖任何预置数据。
 *
 * 用 node:test + app.inject：进程内调用，不占端口、不起 HTTP 服务，
 * 但走的是完整的路由栈（含 CSRF 钩子、鉴权、错误处理）。
 */

const PASSWORD = "test-password-12345";

const accounts = [
  { handle: "t_member", role: "member", id: "" },
  { handle: "t_veteran", role: "veteran", id: "" },
  { handle: "t_mod", role: "moderator", id: "" },
  { handle: "t_admin", role: "admin", id: "" },
];

let app;
/** 每个账号需要回传的 cookie（会话 + CSRF secret），登录一次复用。 */
const jars = new Map();
/** 每个账号的 CSRF 令牌。 */
const csrfTokens = new Map();

/**
 * 取某账号要带上的 cookie。
 *
 * **必须同时带上 _csrf**：插件的 secret 存在这个 cookie 里，
 * 令牌是用它签的。只传 tiez_session 的话服务端找不到 secret，
 * 会抛 "Missing csrf secret" → 403。
 * 真实浏览器同源请求会自动带上两个 cookie，所以这是测试要还原的行为，
 * 而不是产品的问题。
 */
function cookiesOf(handle) {
  const jar = jars.get(handle);
  assert.ok(jar, `没有 ${handle} 的会话`);
  return jar;
}

/** 发一个带会话与 CSRF 令牌的写请求。 */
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

/** 读请求：不需要 CSRF 令牌，但 cookie 要带全。 */
async function read(handle, url) {
  return app.inject({
    method: "GET",
    url,
    ...(handle ? { cookies: cookiesOf(handle) } : {}),
  });
}

/**
 * 清理测试账号。
 *
 * 顺序与手段都是有依据的，三条都是实测踩出来的：
 *
 * 1. **不能直接删用户**。posts.author_id 是 restrict（不是 cascade），
 *    先删用户会报 "violates foreign key constraint posts_author_id_users_id_fk"。
 *    所以先清内容。
 *
 * 2. **审计记录删不掉，也不该删**。audit_logs 有触发器禁止 UPDATE/DELETE，
 *    而 actor_id 的外键现在是 restrict —— 有审计记录的账号根本不可能物理删除。
 *    这不是缺陷：审计的意义就是「谁做过什么」不能被抹掉。
 *    清理账号的正解是软删除（status = deleted），把 handle 让出来给下次运行。
 *
 * 3. 所以这里做的是「标记为已删除 + 改掉 handle」，而不是物理删除。
 *    下次 before 钩子看到 handle 已被占用时，会先把这个软删除的账号挪开。
 */
async function cleanupAccounts() {
  const uid = "(select id from users where handle like 't\\_%')";
  await db.execute(sql.raw("delete from posts where author_id in " + uid));
  await db.execute(sql.raw("delete from threads where author_id in " + uid));
  await db.execute(sql.raw("delete from reactions where user_id in " + uid));
  await db.execute(sql.raw("delete from subscriptions where user_id in " + uid));
  await db.execute(sql.raw("delete from notifications where user_id in " + uid));
  await db.execute(sql.raw("delete from entries where created_by in " + uid));
  /**
   * 软删除并腾出唯一键。
   *
   * 物理删除被审计外键挡住（这是设计，不是 bug）。
   * handle 与 email 上都有唯一索引，**两个都要改**：只改 handle 的话，
   * 下次插入会撞 users_email_lower_idx（实测踩过，脏数据留在库里）。
   *
   * 条件用 "handle not like '%_del_%'" 而不是 "status <> 'deleted'"：
   * 后者会让「已软删但唯一键还没腾开」的半成品永远卡住，
   * 而前者只处理还没处理过的行，重复执行不会把后缀越拼越长（实测踩过）。
   */
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = handle || '_del_' || extract(epoch from now())::bigint, " +
    "email = email || '_del_' || extract(epoch from now())::bigint " +
    "where handle like 't\\_%' and handle not like '%\\_del\\_%'"
  ));
}

/** 建一条主题，返回 id。 */
async function createThread(handle) {
  const boardRows = await db.select({ id: boards.id }).from(boards).limit(1);
  const boardId = boardRows[0]?.id;
  assert.ok(boardId, "测试需要至少一个板块；请先 npm run db:seed");

  const res = await write(handle, "POST", "/api/threads", {
    boardId,
    title: `权限测试主题 ${Date.now()}${Math.floor(Math.random() * 1000)}`,
    bodyHtml: "<p>这是一条用于权限测试的主题正文。</p>",
    tags: [],
  });
  assert.equal(res.statusCode, 201, `建主题失败：${res.body}`);
  return JSON.parse(res.body).threadId;
}

before(async () => {
  const reachable = await pingDb();
  assert.ok(reachable, "测试需要数据库；请先 npm run db:migrate");

  app = await buildServer();
  await app.ready();

  await cleanupAccounts();

  const passwordHash = await hashPassword(PASSWORD);
  for (const account of accounts) {
    const rows = await db
      .insert(users)
      .values({
        handle: account.handle,
        displayName: account.handle,
        email: `${account.handle}@test.invalid`,
        passwordHash,
        role: account.role,
        trustLevel: account.role === "member" ? 0 : 3,
      })
      .returning({ id: users.id });
    account.id = rows[0].id;

    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { identifier: account.handle, password: PASSWORD },
    });
    assert.equal(login.statusCode, 200, `${account.handle} 登录失败`);

    const jar = {};
    for (const cookie of login.cookies) {
      jar[cookie.name] = cookie.value;
    }
    assert.ok(jar.tiez_session, `${account.handle} 没有拿到会话 cookie`);
    jars.set(account.handle, jar);

    // 取令牌：这一步会下发 _csrf cookie，要一并收进 jar。
    const tokenRes = await app.inject({
      method: "GET",
      url: "/api/csrf-token",
      cookies: jar,
    });
    assert.equal(tokenRes.statusCode, 200);
    for (const cookie of tokenRes.cookies) {
      jar[cookie.name] = cookie.value;
    }
    csrfTokens.set(account.handle, JSON.parse(tokenRes.body).token);
  }
});

after(async () => {
  await cleanupAccounts();
  await app.close();
  await closeDb();
});

describe("权限矩阵：角色边界", () => {
  test("moderator 不能访问管理后台", async () => {
    for (const url of ["/api/admin/users", "/api/admin/boards"]) {
      const res = await read("t_mod", url);
      assert.equal(res.statusCode, 403, `${url} 应拒绝 moderator`);
    }
  });

  test("moderator 不能改别人的角色", async () => {
    const res = await write("t_mod", "PUT", `/api/admin/users/${accounts[0].id}/role`, {
      role: "admin",
    });
    assert.equal(res.statusCode, 403);

    // 403 是面子，数据是里子 —— 确认角色真的没变。
    const rows = await db
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, accounts[0].id));
    assert.equal(rows[0]?.role, "member");
  });

  test("admin 能改别人的角色", async () => {
    const promote = await write("t_admin", "PUT", `/api/admin/users/${accounts[1].id}/role`, {
      role: "moderator",
    });
    assert.equal(promote.statusCode, 200);

    const after = await db
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, accounts[1].id));
    assert.equal(after[0]?.role, "moderator");

    // 还原，免得影响后面的用例。
    await write("t_admin", "PUT", `/api/admin/users/${accounts[1].id}/role`, { role: "veteran" });
  });

  test("admin 不能改自己的角色", async () => {
    const res = await write("t_admin", "PUT", `/api/admin/users/${accounts[3].id}/role`, {
      role: "member",
    });
    assert.equal(res.statusCode, 422);
  });

  test("moderator 可以改主题状态，成员不行", async () => {
    const threadId = await createThread("t_member");

    const denied = await write("t_member", "PUT", `/api/threads/${threadId}/status`, { pinned: true });
    assert.equal(denied.statusCode, 403);

    const allowed = await write("t_mod", "PUT", `/api/threads/${threadId}/status`, { pinned: true });
    assert.equal(allowed.statusCode, 200);
    assert.equal(JSON.parse(allowed.body).isPinned, true);
  });

  test("锁定的主题不能再回复", async () => {
    const threadId = await createThread("t_member");
    const lock = await write("t_mod", "PUT", `/api/threads/${threadId}/status`, { locked: true });
    assert.equal(lock.statusCode, 200);

    const reply = await write("t_member", "POST", `/api/threads/${threadId}/posts`, {
      bodyHtml: "<p>锁了还能回吗</p>",
    });
    assert.equal(reply.statusCode, 409);
  });

  test("不是作者就不能编辑楼层", async () => {
    const threadId = await createThread("t_member");
    const detail = await read("t_member", `/api/threads/${threadId}`);
    const postId = JSON.parse(detail.body).posts[0].id;

    const res = await write("t_veteran", "PATCH", `/api/posts/${postId}`, {
      bodyHtml: "<p>偷改别人的帖子</p>",
    });
    assert.equal(res.statusCode, 403);
  });

  test("首楼不能单独删除", async () => {
    const threadId = await createThread("t_member");
    const detail = await read("t_member", `/api/threads/${threadId}`);
    const postId = JSON.parse(detail.body).posts[0].id;

    const res = await write("t_member", "DELETE", `/api/posts/${postId}`);
    assert.equal(res.statusCode, 422);
  });

  test("信任等级不够不能写条目", async () => {
    const res = await write("t_member", "POST", "/api/entries", {
      slug: "t-entry-should-fail",
      title: "这个条目不该被创建",
      bodyHtml: "<p>正文内容足够长。</p>",
    });
    assert.equal(res.statusCode, 403);
  });

  test("维护者能写条目", async () => {
    const res = await write("t_mod", "POST", "/api/entries", {
      slug: `t-entry-${Date.now()}`,
      title: "权限测试条目",
      bodyHtml: "<p>维护者可以创建条目的正文。</p>",
    });
    assert.equal(res.statusCode, 201);
  });
});

describe("CSRF", () => {
  test("写请求缺令牌被拒", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/threads",
      cookies: cookiesOf("t_member"),
      payload: { boardId: "x", title: "没有令牌", bodyHtml: "<p>正文</p>", tags: [] },
    });
    assert.equal(res.statusCode, 403);
  });

  test("读请求不需要令牌", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/threads?limit=1",
      cookies: cookiesOf("t_member"),
    });
    assert.equal(res.statusCode, 200);
  });

  test("登录与注册豁免令牌", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { identifier: "t_member", password: PASSWORD },
    });
    assert.equal(res.statusCode, 200);
  });
});


describe("封禁与删除账号", () => {
  test("维护者能禁言，也能解除", async () => {
    // 建一个一次性账号，避免影响其它用例。
    const victim = await createTempUser("t_victim1");

    const suspend = await write("t_mod", "PUT", `/api/moderation/users/${victim.id}/suspension`, {
      suspended: true,
    });
    assert.equal(suspend.statusCode, 200);

    // 数据是里子：确认状态真的写进去了。
    const rows = await db.select({ status: users.status }).from(users).where(eq(users.id, victim.id));
    assert.equal(rows[0]?.status, "suspended");

    const restore = await write("t_mod", "PUT", `/api/moderation/users/${victim.id}/suspension`, {
      suspended: false,
    });
    assert.equal(restore.statusCode, 200);
    const after = await db.select({ status: users.status }).from(users).where(eq(users.id, victim.id));
    assert.equal(after[0]?.status, "active");
  });

  test("被禁言的人不能发帖", async () => {
    const victim = await createTempUser("t_victim2");
    await write("t_mod", "PUT", `/api/moderation/users/${victim.id}/suspension`, {
      suspended: true,
    });

    // 用被禁言账号自己的会话发帖，应当被拦。
    const boardRows = await db.select({ id: boards.id }).from(boards).limit(1);
    const res = await write(victim.handle, "POST", "/api/threads", {
      boardId: boardRows[0].id,
      title: "被禁言还想发帖",
      bodyHtml: "<p>这条不该成功。</p>",
      tags: [],
    });
    assert.equal(res.statusCode, 403);
  });

  test("不能禁言自己", async () => {
    const res = await write("t_mod", "PUT", `/api/moderation/users/${accounts[2].id}/suspension`, {
      suspended: true,
    });
    assert.equal(res.statusCode, 422);
  });

  test("维护者不能删除账号", async () => {
    const victim = await createTempUser("t_victim3");
    const res = await write("t_mod", "DELETE", `/api/moderation/users/${victim.id}`);
    assert.equal(res.statusCode, 403);
  });

  test("管理员能删除没有痕迹的账号（物理删除）", async () => {
    const victim = await createTempUser("t_victim4");

    const res = await write("t_admin", "DELETE", `/api/moderation/users/${victim.id}`);
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).mode, "hard");

    const rows = await db.select({ id: users.id }).from(users).where(eq(users.id, victim.id));
    assert.equal(rows.length, 0, "物理删除后不应还有这行");
  });

  test("有痕迹的账号只能软删除，且唯一键被腾出", async () => {
    // 让这个账号产生审计痕迹：用管理员改它的角色。
    const victim = await createTempUser("t_victim5");
    await write("t_admin", "PUT", `/api/admin/users/${victim.id}/role`, { role: "veteran" });

    const res = await write("t_admin", "DELETE", `/api/moderation/users/${victim.id}`);
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).mode, "soft");

    const rows = await db
      .select({ status: users.status, handle: users.handle })
      .from(users)
      .where(eq(users.id, victim.id));
    assert.equal(rows[0]?.status, "deleted");
    // handle 必须被改掉，否则同名用户永远无法再注册。
    assert.ok(rows[0]?.handle.includes("_del_"), "软删除应当腾出 handle");
  });

  test("不能删除自己", async () => {
    const res = await write("t_admin", "DELETE", `/api/moderation/users/${accounts[3].id}`);
    assert.equal(res.statusCode, 422);
  });
});

/**
 * 建一个一次性账号并给它一个会话，返回 id / handle。
 *
 * **用 createSession 而不是走登录接口**：登录有 5 次/分钟的限流，
 * 而这一组用例要建六七个账号 —— 走登录必然撞 429。
 * 这里要测的是权限，不是登录，所以直接造会话更贴题，也更稳。
 */
async function createTempUser(handle) {
  const passwordHash = await hashPassword(PASSWORD);
  const rows = await db
    .insert(users)
    .values({
      handle,
      displayName: handle,
      email: `${handle}@test.invalid`,
      passwordHash,
      role: "member",
      trustLevel: 0,
    })
    .returning({ id: users.id });

  const session = await createSession(rows[0].id, {});
  const jar = { tiez_session: session.id };
  jars.set(handle, jar);

  const tokenRes = await app.inject({ method: "GET", url: "/api/csrf-token", cookies: jar });
  for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
  csrfTokens.set(handle, JSON.parse(tokenRes.body).token);

  return { id: rows[0].id, handle };
}
describe("匿名访问", () => {
  test("未登录不能发帖", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/threads",
      payload: { boardId: "x", title: "匿名发帖", bodyHtml: "<p>正文</p>", tags: [] },
    });
    // 没令牌时先被 CSRF 拦（403），带令牌才是 401；两种都算拦住。
    assert.ok(res.statusCode === 401 || res.statusCode === 403);
  });

  test("公开接口不需要登录", async () => {
    const res = await app.inject({ method: "GET", url: "/api/public/boards" });
    assert.equal(res.statusCode, 200);
  });

  test("公开接口不泄漏敏感字段", async () => {
    const res = await app.inject({ method: "GET", url: "/api/public/threads?limit=5" });
    assert.equal(res.statusCode, 200);
    for (const leaked of ["email", "passwordHash", "trustLevel"]) {
      assert.equal(res.body.includes(leaked), false, `公开接口泄漏了 ${leaked}`);
    }
  });
});