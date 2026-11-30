import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, tags, threadTags, threads, users } from "../apps/api/src/db/schema.ts";
import { buildServer } from "../apps/api/src/server.ts";

/** 标签筛选：多标签不得重复行，否则 hasMore 与实际余量对不上。 */

const PREFIX = "tgf_";
const TAG = `${PREFIX}target`;
const OTHER = `${PREFIX}other`;

let app;
let boardId = "";
const userIds = {};
const tagIds = {};

async function insertUser(key) {
  const [row] = await db
    .insert(users)
    .values({
      handle: `${PREFIX}${key}`,
      displayName: `TGF ${key}`,
      email: `${PREFIX}${key}@test.local`,
    })
    .returning({ id: users.id });
  assert.ok(row);
  userIds[key] = row.id;
  return row.id;
}

async function insertThread(title) {
  const [row] = await db
    .insert(threads)
    .values({
      boardId,
      authorId: userIds.author,
      title,
      kind: "discussion",
      status: "open",
    })
    .returning({ id: threads.id });
  assert.ok(row);
  return row.id;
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
    .values({ slug: `${PREFIX}board`, name: "标签板块", description: "", position: 973 })
    .returning({ id: boards.id });
  assert.ok(board);
  boardId = board.id;

  await insertUser("author");

  for (const [key, slug] of [["target", TAG], ["other", OTHER]]) {
    const [row] = await db
      .insert(tags)
      .values({ slug, name: key.toUpperCase() })
      .returning({ id: tags.id });
    assert.ok(row);
    tagIds[key] = row.id;
  }

  /* 三个主题挂 TARGET，前两个兼挂 OTHER：旧 join 写法会变成 5 行。 */
  const linked = [
    await insertThread(`${PREFIX}一号`),
    await insertThread(`${PREFIX}二号`),
    await insertThread(`${PREFIX}三号`),
  ];
  const links = [];
  for (const threadId of linked) {
    links.push({ threadId, tagId: tagIds.target });
  }
  links.push({ threadId: linked[0], tagId: tagIds.other });
  links.push({ threadId: linked[1], tagId: tagIds.other });
  await db.insert(threadTags).values(links);
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("GET /api/threads?tag=", () => {
  test("只回挂了该标签的主题，多标签不会让同一条重复出现", async () => {
    const response = await app.inject({ method: "GET", url: `/api/threads?tag=${TAG}&limit=20` });
    assert.equal(response.statusCode, 200, response.body);

    const mine = response.json().threads.filter((thread) => thread.title.startsWith(PREFIX));
    // 顺序交给接口自己的排序（默认按最新回复），这里只关心「有哪几条、有没有重复」。
    assert.deepEqual(
      mine.map((thread) => thread.title).sort(),
      [`${PREFIX}一号`, `${PREFIX}二号`, `${PREFIX}三号`].sort(),
    );
    assert.equal(new Set(mine.map((thread) => thread.id)).size, mine.length, "同一主题不该出现两次");
  });

  test("翻页不重复也不漏：每页 1 条翻完，id 既不重复也不丢", async () => {
    const seen = [];
    let cursor = "";
    for (let page = 0; page < 10; page += 1) {
      const url = `/api/threads?tag=${TAG}&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const response = await app.inject({ method: "GET", url });
      assert.equal(response.statusCode, 200, response.body);
      const body = response.json();
      for (const thread of body.threads) {
        if (thread.title.startsWith(PREFIX)) seen.push(thread.title);
      }
      cursor = body.nextCursor ?? "";
      if (!cursor) break;
    }

    assert.deepEqual(
      seen.slice().sort(),
      [`${PREFIX}一号`, `${PREFIX}二号`, `${PREFIX}三号`].sort(),
      "翻完应该正好是这三条，一条不多一条不少",
    );
    assert.equal(new Set(seen).size, seen.length, "翻页过程中不该出现重复条目");
  });

  test("大小写不敏感；没有匹配的主题返回空数组而不是报错", async () => {
    const upper = await app.inject({ method: "GET", url: `/api/threads?tag=${TAG.toUpperCase()}&limit=20` });
    assert.equal(upper.statusCode, 200);
    assert.equal(upper.json().threads.filter((thread) => thread.title.startsWith(PREFIX)).length, 3);

    const missing = await app.inject({ method: "GET", url: `/api/threads?tag=${PREFIX}nobody&limit=20` });
    assert.equal(missing.statusCode, 200);
    assert.deepEqual(missing.json().threads, []);
  });

  test("空串等同没给：tag= 不过滤", async () => {
    const blank = await app.inject({ method: "GET", url: "/api/threads?tag=&limit=20" });
    assert.equal(blank.statusCode, 200);
    assert.ok(
      blank.json().threads.length > 3,
      "空 tag 应退回全站列表，而不是退化成空结果",
    );
  });
});

describe("GET /api/public/tags/:slug", () => {
  test("回标签名与主题数，数字与列表接口一致", async () => {
    const detail = await app.inject({ method: "GET", url: `/api/public/tags/${TAG}` });
    assert.equal(detail.statusCode, 200, detail.body);
    assert.match(detail.headers["cache-control"], /max-age=60/);
    assert.deepEqual(detail.json().tag, { slug: TAG, name: "TARGET", threadCount: 3 });

    const list = await app.inject({ method: "GET", url: `/api/threads?tag=${TAG}&limit=20` });
    assert.equal(
      list.json().threads.filter((thread) => thread.title.startsWith(PREFIX)).length,
      detail.json().tag.threadCount,
      "标签页标题上的数字必须与列表实际条数一致",
    );
  });

  test("不存在的标签回 404，而不是空对象", async () => {
    const response = await app.inject({ method: "GET", url: `/api/public/tags/${PREFIX}nobody` });
    assert.equal(response.statusCode, 404);
    assert.equal(response.json().error.code, "not_found");
  });
});
