import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { buildServer } from "../apps/api/src/server.ts";
import { storageRoot } from "../apps/api/src/modules/files/storage.ts";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { sql } from "drizzle-orm";

/**
 * 上传与取图。
 *
 * 这些用例盯的是「谁能传、能传什么、传完能不能取回来」三件事，
 * 以及图片进正文时那条清洗规则有没有真的只放行站内地址。
 */

const PASSWORD = "test-password-12345";

/** 1×1 的 PNG。手边没有图片文件，用一段固定的 base64 比读磁盘上的二进制更稳。 */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const app = await buildServer();
const jars = new Map();
const tokens = new Map();
const uploadedKeys = [];

/** 拼一份 multipart 请求体。只有一张图，字段名固定 file。 */
function multipart(filename, bytes, contentType) {
  const boundary = "----tiez" + Math.random().toString(16).slice(2);
  const head = Buffer.from(
    "--" + boundary + "\r\n" +
      'Content-Disposition: form-data; name="file"; filename="' + filename + '"\r\n' +
      "Content-Type: " + contentType + "\r\n\r\n",
    "utf8",
  );
  const tail = Buffer.from("\r\n--" + boundary + "--\r\n", "utf8");
  return {
    payload: Buffer.concat([head, bytes, tail]),
    contentType: "multipart/form-data; boundary=" + boundary,
  };
}

async function signIn(handle) {
  const jar = {};
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { identifier: handle, password: PASSWORD },
  });
  assert.equal(response.statusCode, 200, "登录失败：" + response.body);
  for (const cookie of response.cookies) jar[cookie.name] = cookie.value;

  const csrf = await app.inject({
    method: "GET",
    url: "/api/csrf-token",
    cookies: jar,
  });
  assert.equal(csrf.statusCode, 200);
  for (const cookie of csrf.cookies) jar[cookie.name] = cookie.value;
  jars.set(handle, jar);
  tokens.set(handle, JSON.parse(csrf.body).token);
  return jar;
}

function upload(handle, filename, bytes, contentType) {
  const { payload, contentType: type } = multipart(filename, bytes, contentType);
  return app.inject({
    method: "POST",
    url: "/api/uploads",
    payload,
    headers: { "content-type": type, "x-csrf-token": tokens.get(handle) },
    cookies: jars.get(handle),
  });
}

before(async () => {
  await pingDb();
  await app.ready();
  await cleanup();

  const boardRows = await db.select({ id: boards.id }).from(boards).limit(1);
  assert.ok(boardRows[0], "需要至少一个板块");

  await db.insert(users).values([
    {
      handle: "f_member",
      displayName: "上传测试",
      email: "f_member@example.test",
      passwordHash: await hashPassword(PASSWORD),
      role: "member",
      trustLevel: 3,
    },
    {
      handle: "f_quiet",
      displayName: "只看不传",
      email: "f_quiet@example.test",
      passwordHash: await hashPassword(PASSWORD),
      role: "member",
    },
  ]);

  await signIn("f_member");
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

async function cleanup() {
  for (const key of uploadedKeys) {
    await rm(join(storageRoot(), key), { force: true });
  }
  await db.execute(
    "delete from files where uploaded_by in (select id from users where handle like 'f\\_%')",
  );
  await db.execute(
    "update users set status = 'deleted', handle = 'gone_' || substr(id::text, 1, 16), " +
      "display_name = 'gone_' || substr(id::text, 1, 16), email = substr(id::text, 1, 16) || '@gone.test' " +
      "where handle like 'f\\_%'",
  );
}

test("未登录上传先被 CSRF 栅栏挡住", async () => {
  const { payload, contentType } = multipart("a.png", PNG_1X1, "image/png");
  const response = await app.inject({
    method: "POST",
    url: "/api/uploads",
    payload,
    headers: { "content-type": contentType },
  });
  assert.equal(response.statusCode, 403);
});

test("上传一张 PNG：返回地址与像素尺寸，库里留下记录", async () => {
  const response = await upload("f_member", "dot.png", PNG_1X1, "image/png");
  assert.equal(response.statusCode, 201, response.body);
  const body = JSON.parse(response.body);
  assert.match(body.key, /^\d{4}\/\d{2}\/[0-9a-f-]{36}\.png$/);
  assert.equal(body.url, "/uploads/" + body.key);
  assert.equal(body.mimeType, "image/png");
  assert.equal(body.size, PNG_1X1.length);
  assert.equal(body.width, 1);
  assert.equal(body.height, 1);
  uploadedKeys.push(body.key);

  const rows = await db.execute(
    sql`select filename, mime_type, size from files where key = ${body.key}`,
  );
  assert.equal(rows.rows.length, 1);
  assert.equal(rows.rows[0].filename, "dot.png");
});

test("取图是公开的，带内容类型与长缓存", async () => {
  const upload1 = await upload("f_member", "public.png", PNG_1X1, "image/png");
  const { key } = JSON.parse(upload1.body);
  uploadedKeys.push(key);

  const response = await app.inject({ method: "GET", url: "/uploads/" + key });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["content-type"], "image/png");
  assert.match(String(response.headers["cache-control"]), /immutable/);
  assert.equal(response.rawPayload.length, PNG_1X1.length);
});

test("不存在的 key 返回 404", async () => {
  const response = await app.inject({ method: "GET", url: "/uploads/2026/01/nope.png" });
  assert.equal(response.statusCode, 404);
});

test("路径穿越读不到上传目录之外的文件", async () => {
  const response = await app.inject({ method: "GET", url: "/uploads/..%2F..%2F..%2Fetc%2Fpasswd" });
  assert.equal(response.statusCode, 404);
  assert.ok(!response.body.includes("root:"));
});

test("非图片与 SVG 都拒收：类型判定读魔数，不看扩展名", async () => {
  const text = await upload("f_member", "note.png", Buffer.from("这不是图片"), "image/png");
  assert.equal(text.statusCode, 422);
  assert.match(text.body, /PNG \/ JPEG \/ WebP/);

  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const svgResponse = await upload("f_member", "x.svg", svg, "image/svg+xml");
  assert.equal(svgResponse.statusCode, 422);
});

test("超过 5 MB 拒收", async () => {
  const big = Buffer.concat([PNG_1X1, Buffer.alloc(5 * 1024 * 1024)]);
  const response = await upload("f_member", "big.png", big, "image/png");
  assert.ok(response.statusCode === 422 || response.statusCode === 413, "实际：" + response.statusCode);
});

test("正文里的图片只放行站内 /uploads/ 地址", async () => {
  const created = await app.inject({
    method: "POST",
    url: "/api/threads",
    headers: { "x-csrf-token": tokens.get("f_member") },
    cookies: jars.get("f_member"),
    payload: {
      boardId: (await db.select({ id: boards.id }).from(boards).limit(1))[0].id,
      title: "带图的主题",
      bodyHtml:
        '<p>图一 <img src="/uploads/2026/01/ok.png" alt="站内"> ' +
        '<img src="https://evil.test/x.png" alt="外链"> ' +
        '<img src="data:image/png;base64,AAAA" alt="内联"></p>',
      tags: [],
    },
  });
  assert.equal(created.statusCode, 201, created.body);
  const threadId = JSON.parse(created.body).threadId;

  const detail = await app.inject({
    method: "GET",
    url: "/api/threads/" + threadId,
    cookies: jars.get("f_member"),
  });
  assert.equal(detail.statusCode, 200);
  const html = detail.body;
  assert.ok(html.includes("/uploads/2026/01/ok.png"), "站内图应保留");
  assert.ok(!html.includes("evil.test"), "外链图应被丢掉");
  assert.ok(!html.includes("data:image"), "内联图应被丢掉");

  await db.execute(sql`delete from threads where id = ${threadId}`);
});
