import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { buildServer } from "../apps/api/src/server.ts";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";

/**
 * M7：站点设置的「出口」与「闸门」。
 *
 * 这里测的全是别处测不到的东西：
 *   - 页脚 HTML 是管理员输入的 HTML，出口必须清洗（否则全站每页都有 XSS）
 *   - 地址类设置要过协议白名单（javascript: 进了 <img src> 就能执行）
 *   - 限速的时间窗与次数真的来自设置，而不是注册路由时写死的常量
 */

const PASSWORD = "test-password-12345";

const DEFAULT_SETTINGS = {
  "site.title": "Tiez",
  "site.description": "Tiez 论坛的最新主题",
  "site.url": "",
  "site.keywords": "",
  "site.logoUrl": "",
  "site.faviconUrl": "",
  "site.footerHtml": "",
  "registration.mode": "open",
  "content.minPostLength": 2,
  "content.maxPostLength": 60000,
  "content.maxTagsPerThread": 4,
  "content.entryMinTrust": 3,
  "rateLimit.enabled": true,
  "rateLimit.windowMs": 60000,
  "rateLimit.max": 60,
  "rateLimit.authMultiplier": 2,
  "user.handleChangeEnabled": false,
  "mail.passwordResetEnabled": true,
  "mail.emailVerificationRequired": false,
  "audit.retentionDays": 180,
};

const accounts = [{ handle: "w_admin", role: "admin", trust: 3, id: "" }];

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
  return app.inject({ method: "GET", url, ...(handle ? { cookies: cookiesOf(handle) } : {}) });
}

async function setSettings(values) {
  return write("w_admin", "PUT", "/api/admin/settings", { values });
}

async function setSettingsOk(values) {
  const res = await setSettings(values);
  assert.equal(res.statusCode, 200, "设置应保存成功：" + res.body);
  return JSON.parse(res.body);
}

/** 把设置改回默认值。测试之间必须复位，否则会污染同库跑的其它文件。 */
async function resetSettings() {
  const res = await setSettings(DEFAULT_SETTINGS);
  assert.equal(res.statusCode, 200, "复位设置失败：" + res.body);
}

/** 等真实时间过去，让限速窗口自然过期。 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cleanup() {
  const uid = "(select id from users where handle like 'w\\_%')";
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(sql.raw("delete from sessions where user_id in " + uid));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 'w\\_%'"
  ));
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

  await resetSettings();
});

after(async () => {
  await resetSettings();
  await cleanup();
  await app.close();
  await closeDb();
});

describe("页脚 HTML 清洗", () => {
  test("script 与事件属性被丢掉，链接保留并补 rel", async () => {
    const dirty =
      '<p>备案号 <a href="https://example.test/icp" onclick="steal()">查看</a></p>' +
      "<script>alert(1)</script>" +
      '<img src="x" onerror="alert(2)">';
    await setSettingsOk({ "site.footerHtml": dirty });

    const config = JSON.parse((await read(null, "/api/public/config")).body);
    const footer = String(config.footerHtml);

    assert.ok(footer.includes("备案号"), "正常文字要留下来：" + footer);
    assert.ok(footer.includes("https://example.test/icp"), "https 链接要保留：" + footer);
    assert.ok(footer.includes('rel="nofollow ugc noopener"'), "外链必须带 rel：" + footer);
    assert.ok(!footer.includes("<script"), "script 标签不能出去：" + footer);
    assert.ok(!footer.includes("alert(1)"), "script 内容不能出去：" + footer);
    assert.ok(!footer.includes("onerror"), "事件属性不能出去：" + footer);
    assert.ok(!footer.includes("onclick"), "事件属性不能出去：" + footer);
    assert.ok(!footer.includes("<img"), "img 不在白名单里：" + footer);
  });

  test("javascript: 与 data: 链接被丢掉", async () => {
    await setSettingsOk({
      "site.footerHtml": '<a href="javascript:alert(1)">x</a><a href="data:text/html,hi">y</a>',
    });
    const config = JSON.parse((await read(null, "/api/public/config")).body);
    assert.ok(!String(config.footerHtml).includes("javascript:"), "javascript: 必须被拦：" + config.footerHtml);
    assert.ok(!String(config.footerHtml).includes("data:"), "data: 必须被拦：" + config.footerHtml);
  });
});

describe("地址类设置的协议白名单", () => {
  test("javascript: 与协议相对地址被拒，站内路径与 https 通过", async () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "//evil.test/x"]) {
      const res = await setSettings({ "site.url": bad });
      assert.equal(res.statusCode, 422, bad + " 应被拒绝，实际：" + res.body);
    }

    const relative = await setSettings({ "site.url": "/forum" });
    assert.equal(relative.statusCode, 200, "站内路径应通过：" + relative.body);

    const absolute = await setSettings({ "site.url": "https://tiez.example.test" });
    assert.equal(absolute.statusCode, 200, "https 应通过：" + absolute.body);

    const config = JSON.parse((await read(null, "/api/public/config")).body);
    assert.equal(config.siteUrl, "https://tiez.example.test");
  });
});

describe("站点地址影响 feed 的绝对链接", () => {
  test("填了站点地址后 feed 用它拼链接", async () => {
    await setSettingsOk({ "site.url": "https://feed.example.test" });
    const feed = await read(null, "/feed.atom");
    assert.equal(feed.statusCode, 200, feed.body);
    assert.ok(
      feed.body.includes("https://feed.example.test/t/") ||
        feed.body.includes("https://feed.example.test/"),
      "feed 里应出现站点地址：" + feed.body.slice(0, 400),
    );
    assert.ok(!feed.body.includes("undefined"), "不能拼出 undefined：" + feed.body.slice(0, 400));
  });
});

describe("限速来自设置", () => {
  test("把限额调到 1 次/秒后第二次请求 429，改回后恢复", async () => {
    await setSettingsOk({ "rateLimit.max": 1, "rateLimit.windowMs": 1000, "rateLimit.enabled": true });

    const first = await read(null, "/api/public/config");
    assert.equal(first.statusCode, 200, first.body);

    const second = await read(null, "/api/public/config");
    assert.equal(second.statusCode, 429, "超过设置里的 1 次应被限流：" + second.body);

    // 窗口只有 1 秒，等它过期再复位，避免把 429 带进后续测试。
    await sleep(1200);
    await resetSettings();
    await read("w_admin", "/api/admin/settings");
    await sleep(50);

    const back = await read(null, "/api/public/config");
    assert.equal(back.statusCode, 200, "复位后应恢复正常：" + back.body);
  });

  test("关掉限速后连发不再 429", async () => {
    await setSettingsOk({ "rateLimit.max": 1, "rateLimit.windowMs": 1000, "rateLimit.enabled": false });
    await read("w_admin", "/api/admin/settings");

    for (let i = 0; i < 4; i += 1) {
      const res = await read(null, "/api/public/config");
      assert.equal(res.statusCode, 200, "第 " + (i + 1) + " 次被限流了：" + res.body);
    }

    await resetSettings();
    await read("w_admin", "/api/admin/settings");
    await sleep(1200);
  });
});
