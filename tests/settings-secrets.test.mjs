import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { siteSettings, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";

/**
 * 敏感设置项与配置导出/导入的集成测试。
 *
 * **为什么要它**：这一块出错的方式都很安静 —— 密钥被原样回显到接口里、
 * 「留空保存」把没重填的密钥清掉、导出文件里带着密文或明文、导入把未知键
 * 当默认值吞掉。这些都不会抛异常，只会在某一天变成「我的 SMTP 怎么没了」
 * 或者「凭据怎么进了备份文件」。所以每一条都要有断言盯着。
 *
 * **为什么不验环境变量回退**：回退链在 env.ts 解析时就定型了，而本文件的
 * 静态 import 会被提升到模块体之前，改 process.env 已经太晚。那份用例单独
 * 放在 settings-fallback.test.mjs 里，用动态 import 在解析前设好变量。
 *
 * **为什么要清空 site_settings**：设置是全局的，本文件写入的密钥与标题
 * 会跨文件生效；after 里清空让站点回到默认值。
 */

const PASSWORD = "test-password-12345";
const SMTP_URL = "smtp://mailer:sup3r-s3cret@localhost:2525";
const GITHUB_ID = "gh-client-id-123";
const GITHUB_SECRET = "gh-client-secret-456";

const account = { handle: "ss_admin", id: "" };

let app;
let jar = null;
let csrfToken = "";

function cookiesOf() {
  assert.ok(jar, "没有 admin 的会话");
  return jar;
}

async function write(method, url, payload) {
  return app.inject({
    method,
    url,
    cookies: cookiesOf(),
    headers: csrfToken ? { "x-csrf-token": csrfToken } : {},
    ...(payload === undefined ? {} : { payload }),
  });
}

async function read(url) {
  return app.inject({ method: "GET", url, cookies: cookiesOf() });
}

async function readPublic() {
  const res = await app.inject({ method: "GET", url: "/api/public/config" });
  assert.equal(res.statusCode, 200);
  return JSON.parse(res.body);
}

async function setSettings(values) {
  const res = await write("PUT", "/api/admin/settings", { values });
  assert.equal(res.statusCode, 200, "改设置失败：" + res.body);
  return JSON.parse(res.body);
}

async function storedValue(key) {
  const rows = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, key));
  return rows[0]?.value;
}

async function cleanup() {
  const uid = "(select id from users where handle like 'ss\\_%')";
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(sql.raw("delete from site_settings"));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 'ss\\_%'"
  ));
}

before(async () => {
  const reachable = await pingDb();
  assert.ok(reachable, "测试需要数据库；请先 npm run db:migrate");

  app = await buildServer();
  await app.ready();
  await cleanup();

  const passwordHash = await hashPassword(PASSWORD);
  const rows = await db
    .insert(users)
    .values({
      handle: account.handle,
      displayName: account.handle,
      email: account.handle + "@test.invalid",
      passwordHash,
      role: "admin",
      trustLevel: 3,
    })
    .returning({ id: users.id });
  account.id = rows[0].id;

  const login = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { identifier: account.handle, password: PASSWORD },
  });
  assert.equal(login.statusCode, 200, "admin 登录失败");
  jar = {};
  for (const cookie of login.cookies) jar[cookie.name] = cookie.value;

  const tokenRes = await app.inject({ method: "GET", url: "/api/csrf-token", cookies: jar });
  assert.equal(tokenRes.statusCode, 200);
  for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
  csrfToken = JSON.parse(tokenRes.body).token;
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("敏感设置项", () => {
  test("保存后库里是密文，接口只回状态", async () => {
    const payload = await setSettings({ "mail.smtpUrl": SMTP_URL });

    assert.equal(payload.settings["mail.smtpUrl"], "", "接口不许回显明文");
    assert.equal(payload.secrets["mail.smtpUrl"], "set");

    const stored = await storedValue("mail.smtpUrl");
    assert.equal(typeof stored, "string");
    assert.ok(String(stored).startsWith("v1."), "库里应是带版本号的密文");
    assert.ok(!String(stored).includes("sup3r-s3cret"), "库里不许出现明文");
    assert.ok(!String(stored).includes("localhost:2525"), "连主机名也不该以明文出现");
  });

  test("改别的项不会动已保存的密钥", async () => {
    const payload = await setSettings({ "site.title": "密钥测试站" });
    assert.equal(payload.secrets["mail.smtpUrl"], "set", "没重填就该保持原值");
    assert.equal(payload.settings["mail.smtpUrl"], "");

    assert.equal((await readPublic()).siteTitle, "密钥测试站");
    await setSettings({ "site.title": "Tiez" });
  });

  test("显式清空才删行，公开配置随之不再声称有邮件通道", async () => {
    // 上一条用例里 smtpUrl 还在，所以找回密码可用。
    assert.equal((await readPublic()).passwordResetEnabled, true);

    const payload = await setSettings({ "mail.smtpUrl": "" });
    assert.equal(payload.secrets["mail.smtpUrl"], "unset");
    assert.equal(await storedValue("mail.smtpUrl"), undefined, "清除应当是删行，不是写空串");
    assert.equal((await readPublic()).passwordResetEnabled, false);
  });

  test("需要重启的项会在响应里点名", async () => {
    const payload = await setSettings({ "login.github.clientId": GITHUB_ID });
    assert.ok(
      payload.restartRequired.includes("login.github.clientId"),
      "OAuth 路由在启动时装配，改了必须提示重启",
    );
    // 只有 clientId 没有 secret，provider 还不算配置完整。
    assert.deepEqual((await readPublic()).oauthProviders, []);

    const withSecret = await setSettings({ "login.github.clientSecret": GITHUB_SECRET });
    assert.equal(withSecret.secrets["login.github.clientSecret"], "set");
    const config = await readPublic();
    assert.deepEqual(config.oauthProviders, [{ id: "github", name: "GitHub" }]);
    assert.ok(!JSON.stringify(config).includes(GITHUB_SECRET), "公开配置不许带 client secret");
  });
});

describe("配置导出与导入", () => {
  test("导出不含明文，也不含密文", async () => {
    const res = await read("/api/admin/settings/export");
    assert.equal(res.statusCode, 200);
    assert.match(res.headers["content-disposition"], /attachment; filename="tiez-settings-/);

    const payload = JSON.parse(res.body);
    assert.equal(payload.format, "tiez-settings");
    assert.equal(payload.version, 1);
    assert.equal(payload.settings["login.github.clientSecret"], "");
    assert.equal(payload.secrets["login.github.clientSecret"], "set");

    const text = JSON.stringify(payload);
    assert.ok(!text.includes(GITHUB_SECRET), "导出文件不许带明文密钥");
    assert.ok(!text.includes("v1."), "导出文件不许带密文：换台机器解不开，只会误导人");
  });

  test("导入走同一套校验：未知键与版本号都被拒", async () => {
    const base = JSON.parse((await read("/api/admin/settings/export")).body);

    const unknown = await write("POST", "/api/admin/settings/import", {
      ...base,
      settings: { ...base.settings, "site.nope": 1 },
    });
    assert.equal(unknown.statusCode, 422, "未知键不能被默默忽略");

    const wrongVersion = await write("POST", "/api/admin/settings/import", {
      ...base,
      version: 2,
    });
    assert.equal(wrongVersion.statusCode, 422);

    const wrongFormat = await write("POST", "/api/admin/settings/import", {
      ...base,
      format: "something-else",
    });
    assert.equal(wrongFormat.statusCode, 422);
  });

  test("导入普通项生效，敏感项被跳过并如实告知", async () => {
    const base = JSON.parse((await read("/api/admin/settings/export")).body);
    const res = await write("POST", "/api/admin/settings/import", {
      ...base,
      settings: { ...base.settings, "site.title": "导入后的标题" },
    });
    assert.equal(res.statusCode, 200, res.body);

    const result = JSON.parse(res.body);
    assert.ok(result.imported.includes("site.title"));
    assert.ok(
      result.skippedSecrets.includes("login.github.clientSecret"),
      "敏感项不写库，但要让管理员知道需要重填",
    );
    assert.equal(result.secrets["login.github.clientSecret"], "set", "跳过不等于清除");
    assert.equal((await readPublic()).siteTitle, "导入后的标题");

    await setSettings({ "site.title": "Tiez" });
  });
});
