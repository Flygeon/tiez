import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

/** robots/llms/ai-catalog 路由必须返回正确类型，被 SPA 兜底吃掉时会静默变 HTML。 */

const { buildServer } = await import("../apps/api/src/server.ts");
const { closeDb, pingDb } = await import("../apps/api/src/db/client.ts");

let app;

before(async () => {
  const reachable = await pingDb();
  assert.ok(reachable, "测试需要数据库；请先 npm run db:migrate");
  app = await buildServer();
  await app.ready();
});

after(async () => {
  await app.close();
  await closeDb();
});

describe("robots.txt", () => {
  test("回纯文本，并挡住需要登录的路径", async () => {
    const res = await app.inject({ method: "GET", url: "/robots.txt" });

    assert.equal(res.statusCode, 200);
    assert.match(res.headers["content-type"], /^text\/plain/);
    assert.match(res.headers["cache-control"], /max-age=\d+/);

    const body = res.body;
    assert.ok(body.includes("User-agent: *"), "缺少 User-agent 指令");
    assert.ok(body.includes("Allow: /"), "缺少 Allow: /");
    for (const path of ["/api/", "/admin", "/settings", "/messages"]) {
      assert.ok(body.includes("Disallow: " + path), "缺少 Disallow: " + path);
    }
    assert.ok(!body.includes("<!doctype"), "不应该回 HTML");
  });
});

describe("llms.txt", () => {
  test("以 H1 开头，带 Markdown 链接列表", async () => {
    const res = await app.inject({ method: "GET", url: "/llms.txt" });

    assert.equal(res.statusCode, 200);
    assert.match(res.headers["content-type"], /^text\/plain/);

    const body = res.body;
    assert.ok(body.startsWith("# "), "第一行必须是 H1");
    assert.ok(body.includes("\n> "), "缺少摘要引用块");
    assert.ok(body.includes("## "), "缺少分节标题");
    // 链接必须写成 [标题](地址)，裸 URL 不算。
    assert.match(body, /\[[^\]]+\]\(https?:\/\/[^)]+\)/);
    assert.ok(!body.includes("<!doctype"), "不应该回 HTML");
  });
});

describe("ai-catalog.json", () => {
  const paths = ["/.well-known/ai-catalog.json", "/ai-catalog.json"];

  for (const path of paths) {
    test(path + " 回合法 ARD 清单", async () => {
      const res = await app.inject({ method: "GET", url: path });

      assert.equal(res.statusCode, 200);
      assert.match(res.headers["content-type"], /^application\/json/);

      const manifest = res.json();
      assert.equal(manifest.specVersion, "1.0");
      assert.equal(manifest.version, "1.0");
      assert.ok(Number.isFinite(Date.parse(manifest.updated)), "updated 必须是 ISO 时间");

      assert.match(manifest.host.identifier, /^did:web:/);
      assert.equal(typeof manifest.host.displayName, "string");
      assert.match(manifest.host.documentationUrl, /^https?:\/\//);

      assert.equal(typeof manifest.publisher.name, "string");
      assert.match(manifest.publisher.url, /^https?:\/\//);

      assert.ok(Array.isArray(manifest.agents));
      assert.ok(Array.isArray(manifest.entries));
    });
  }
});
