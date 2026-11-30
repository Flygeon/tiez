import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, posts, tags, threadTags, threads, users } from "../apps/api/src/db/schema.ts";
import { buildServer } from "../apps/api/src/server.ts";

/** 热门标签与活跃成员：重点断言不该算的没算，?limit= 先夹后查。 */

const PREFIX = "pjr_";
/** 三个正常标签 + 一个只挂在软删主题上的幽灵标签（应当永远不出现）。 */
const KNOWN_TAGS = ["pjr_a", "pjr_b", "pjr_c", "pjr_ghost"];

let app;
let boardId = "";

/** @type {Record<string, string>} 标签 slug -> tag id */
const tagIds = {};
/** @type {Record<string, string>} 代号 -> user id */
const userIds = {};

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(days) {
  return new Date(Date.now() - days * DAY_MS);
}

async function insertUser(key, overrides = {}) {
  const [row] = await db
    .insert(users)
    .values({
      handle: `${PREFIX}${key}`,
      displayName: `PJR ${key}`,
      email: `${PREFIX}${key}@test.local`,
      ...overrides,
    })
    .returning({ id: users.id });
  assert.ok(row);
  userIds[key] = row.id;
  return row.id;
}

async function insertThread(options) {
  const [row] = await db
    .insert(threads)
    .values({
      boardId,
      authorId: userIds.author,
      title: options.title ?? `${PREFIX}主题`,
      kind: "discussion",
      status: options.status ?? "open",
      deletedAt: options.deletedAt ?? null,
    })
    .returning({ id: threads.id });
  assert.ok(row);
  return row.id;
}

async function insertPosts(threadId, authorKey, count, overrides = {}) {
  const values = [];
  for (let index = 0; index < count; index += 1) {
    values.push({
      threadId,
      authorId: userIds[authorKey],
      floor: (overrides.startFloor ?? 1) + index,
      bodyMd: "pjr body",
      bodyHtml: "<p>pjr body</p>",
      bodyText: "pjr body",
      state: overrides.state ?? "visible",
      ...(overrides.createdAt ? { createdAt: overrides.createdAt } : {}),
    });
  }
  await db.insert(posts).values(values);
}

async function cleanup() {
  await db.execute(sql`delete from threads where board_id in (select id from boards where slug like ${PREFIX + "%"})`);
  await db.execute(sql`delete from boards where slug like ${PREFIX + "%"}`);
  await db.execute(sql`delete from tags where slug like ${PREFIX + "%"}`);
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
    .values({ slug: `${PREFIX}board`, name: "右栏板块", description: "", position: 972 })
    .returning({ id: boards.id });
  assert.ok(board);
  boardId = board.id;

  await insertUser("author");
  await insertUser("busy");
  await insertUser("quiet");
  await insertUser("suspended", { status: "suspended" });
  await insertUser("gone", { status: "deleted" });

  for (const slug of KNOWN_TAGS) {
    const [row] = await db
      .insert(tags)
      .values({ slug, name: slug.toUpperCase() })
      .returning({ id: tags.id });
    assert.ok(row);
    tagIds[slug] = row.id;
  }

  /* 标签用例数据：pjr_a 应 3、pjr_b 应 2、pjr_c 应 1，只挂软删主题的 pjr_ghost 不出现。 */
  const tagA = [await insertThread({}), await insertThread({}), await insertThread({})];
  const tagB = [await insertThread({}), await insertThread({})];
  const tagC = [await insertThread({})];
  const deletedThread = await insertThread({ deletedAt: daysAgo(1) });
  const archivedThread = await insertThread({ status: "archived" });
  const ghostThread = await insertThread({ deletedAt: daysAgo(2) });

  const links = [
    ...tagA.map((threadId) => ({ threadId, tagId: tagIds.pjr_a })),
    { threadId: deletedThread, tagId: tagIds.pjr_a },
    { threadId: archivedThread, tagId: tagIds.pjr_a },
    ...tagB.map((threadId) => ({ threadId, tagId: tagIds.pjr_b })),
    ...tagC.map((threadId) => ({ threadId, tagId: tagIds.pjr_c })),
    { threadId: ghostThread, tagId: tagIds.pjr_ghost },
  ];
  await db.insert(threadTags).values(links);

  /* 成员用例：busy 12 条应第一，quiet 应 5，suspended 与 gone 不该出现。 */
  const memberThread = await insertThread({ title: `${PREFIX}成员主题` });
  await insertPosts(memberThread, "busy", 12, { startFloor: 1 });
  await insertPosts(memberThread, "quiet", 5, { startFloor: 13 });
  await insertPosts(memberThread, "quiet", 3, { startFloor: 18, state: "hidden" });
  await insertPosts(memberThread, "quiet", 2, { startFloor: 21, createdAt: daysAgo(40) });
  await insertPosts(memberThread, "suspended", 9, { startFloor: 23 });
  await insertPosts(memberThread, "gone", 9, { startFloor: 32 });
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("GET /api/public/tags", () => {
  test("按主题数排序，软删与归档的主题不计入", async () => {
    const response = await app.inject({ method: "GET", url: "/api/public/tags?limit=30" });

    assert.equal(response.statusCode, 200, response.body);
    assert.match(response.headers["cache-control"], /max-age=60/);

    const mine = response.json().tags.filter((tag) => tag.slug.startsWith(PREFIX));
    assert.deepEqual(
      mine.map((tag) => [tag.slug, tag.threadCount]),
      [
        ["pjr_a", 3],
        ["pjr_b", 2],
        ["pjr_c", 1],
      ],
      "软删与归档的主题不应计入，顺序应按主题数降序",
    );
    assert.ok(
      !response.json().tags.some((tag) => tag.slug === "pjr_ghost"),
      "只有软删主题挂着的标签不该出现",
    );
  });

  test("limit 先夹后查：limit=1 只回 1 条，limit=abc 回落到默认 12 条以内", async () => {
    const single = await app.inject({ method: "GET", url: "/api/public/tags?limit=1" });
    assert.equal(single.statusCode, 200);
    assert.equal(single.json().tags.length, 1);

    const fallback = await app.inject({ method: "GET", url: "/api/public/tags?limit=abc" });
    assert.equal(fallback.statusCode, 200);
    assert.ok(fallback.json().tags.length <= 12, "非法 limit 应回落到默认值 12");

    const clamped = await app.inject({ method: "GET", url: "/api/public/tags?limit=9999" });
    assert.equal(clamped.statusCode, 200);
    assert.ok(clamped.json().tags.length <= 30, "limit 应被夹到上限 30");
  });
});

describe("GET /api/public/members", () => {
  test("只算近 30 天的可见楼层，隐藏楼层与停用账号不计入", async () => {
    const response = await app.inject({ method: "GET", url: "/api/public/members?limit=20" });

    assert.equal(response.statusCode, 200, response.body);
    assert.match(response.headers["cache-control"], /max-age=60/);

    const mine = response.json().members.filter((member) => member.handle.startsWith(PREFIX));
    const byHandle = new Map(mine.map((member) => [member.handle, member]));

    assert.equal(byHandle.get("pjr_busy")?.postCount, 12);
    assert.equal(byHandle.get("pjr_quiet")?.postCount, 5, "隐藏楼层与 40 天前的楼层都不该计入");
    assert.ok(!byHandle.has("pjr_suspended"), "停用账号不该出现在活跃成员里");
    assert.ok(!byHandle.has("pjr_gone"), "注销账号不该出现在活跃成员里");

    // 榜首必须是 busy：它的 12 条比库里其它人的都多。
    assert.equal(response.json().members[0]?.handle, "pjr_busy");
  });

  test("公开出口不带邮箱、角色与信任等级", async () => {
    const response = await app.inject({ method: "GET", url: "/api/public/members?limit=20" });
    const mine = response.json().members.find((member) => member.handle === "pjr_busy");
    assert.ok(mine, "应该能读到 pjr_busy");
    assert.deepEqual(Object.keys(mine).sort(), ["avatarUrl", "displayName", "handle", "postCount"]);
  });

  test("limit 先夹后查：limit=1 只回 1 条，limit=9999 夹到 20 条以内", async () => {
    const single = await app.inject({ method: "GET", url: "/api/public/members?limit=1" });
    assert.equal(single.statusCode, 200);
    assert.equal(single.json().members.length, 1);

    const clamped = await app.inject({ method: "GET", url: "/api/public/members?limit=9999" });
    assert.equal(clamped.statusCode, 200);
    assert.ok(clamped.json().members.length <= 20, "limit 应被夹到上限 20");
  });
});
