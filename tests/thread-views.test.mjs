import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { buildServer } from "../apps/api/src/server.ts";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, threads, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { createSession } from "../apps/api/src/lib/session.ts";

/** 浏览量上报：游客免 CSRF、同访客只计一次、登录与游客分账、已删主题 404。 */

const PREFIX = "tv_";
const PASSWORD = "test-password-12345";

let app;
let boardId = "";
let threadId = "";
let userId = "";
let sessionCookie = "";

function view(payload = {}) {
  const { userAgent = "view-test-agent", cookie } = payload;
  return app.inject({
    method: "POST",
    url: `/api/threads/${threadId}/view`,
    headers: {
      "user-agent": userAgent,
      ...(cookie ? { cookie } : {}),
    },
  });
}

async function currentViewCount() {
  const rows = await db
    .select({ viewCount: threads.viewCount })
    .from(threads)
    .where(sql`${threads.id} = ${threadId}`);
  return Number(rows[0]?.viewCount ?? -1);
}

async function cleanup() {
  await db.execute(sql`delete from threads where board_id in (select id from boards where slug like ${PREFIX + "%"})`);
  await db.execute(sql`delete from boards where slug like ${PREFIX + "%"}`);
  await db.execute(
    sql`update users set status = ${"deleted"}, handle = ${"gone_"} || substr(id::text, 1, 16), display_name = ${"gone_"} || substr(id::text, 1, 16), email = ${"gone_"} || substr(id::text, 1, 16) where handle like ${PREFIX + "%"}`,
  );
}

before(async () => {
  await pingDb();
  await cleanup();
  app = await buildServer();

  const [board] = await db
    .insert(boards)
    .values({ slug: `${PREFIX}board`, name: "浏览量板块", description: "", position: 971 })
    .returning({ id: boards.id });
  assert.ok(board);
  boardId = board.id;

  // 先建用户：主题的 author_id 非空，没有作者就插不进去。
  const [user] = await db
    .insert(users)
    .values({
      handle: `${PREFIX}viewer`,
      displayName: "浏览者",
      email: `${PREFIX}viewer@test.local`,
      passwordHash: await hashPassword(PASSWORD),
    })
    .returning({ id: users.id });
  assert.ok(user);
  userId = user.id;

  const [thread] = await db
    .insert(threads)
    .values({ boardId, authorId: userId, title: "浏览量测试主题", kind: "discussion", status: "open" })
    .returning({ id: threads.id });
  assert.ok(thread);
  threadId = thread.id;

  const session = await createSession(userId, { userAgent: "view-test-agent", ipAddress: "127.0.0.1" });
  sessionCookie = `tiez_session=${session.id}`;
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("浏览量上报", () => {
  test("游客不带 CSRF 令牌也能计一次", async () => {
    const before = await currentViewCount();
    const response = await view({ userAgent: "guest-1" });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().viewCount, before + 1);
    assert.equal(await currentViewCount(), before + 1);
  });

  test("同一个访客重复上报只算一次", async () => {
    const before = await currentViewCount();
    const first = await view({ userAgent: "guest-2" });
    const second = await view({ userAgent: "guest-2" });
    assert.equal(first.json().viewCount, before + 1);
    assert.equal(second.json().viewCount, before + 1);
    assert.equal(await currentViewCount(), before + 1);
  });

  test("换一个访客就算新的一次", async () => {
    const before = await currentViewCount();
    const response = await view({ userAgent: "guest-3" });
    assert.equal(response.json().viewCount, before + 1);
  });

  test("登录用户与游客分开记账", async () => {
    const before = await currentViewCount();
    const anonymous = await view({ userAgent: "guest-4" });
    const loggedIn = await view({ userAgent: "guest-4", cookie: sessionCookie });
    assert.equal(anonymous.json().viewCount, before + 1);
    assert.equal(loggedIn.json().viewCount, before + 2);
  });

  test("不存在的主题是 404，且不涨数", async () => {
    const saved = threadId;
    threadId = "00000000-0000-0000-0000-000000000000";
    const response = await view({ userAgent: "guest-5" });
    threadId = saved;
    assert.equal(response.statusCode, 404);
    assert.equal(response.json().error.code, "not_found");
  });

  test("已删除的主题当作不存在", async () => {
    const before = await currentViewCount();
    await db.execute(sql`update threads set deleted_at = now() where id = ${threadId}`);
    const response = await view({ userAgent: "guest-6" });
    assert.equal(response.statusCode, 404);
    await db.execute(sql`update threads set deleted_at = null where id = ${threadId}`);
    assert.equal(await currentViewCount(), before);
  });
});
