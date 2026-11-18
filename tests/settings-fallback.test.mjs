import assert from "node:assert/strict";
import { after, before, test } from "node:test";

/**
 * 环境变量回退的集成测试。
 *
 * **为什么单独一个文件**：回退是在 env.ts 解析那一刻定型的，而 ESM 的静态
 * import 会被提升到模块体之前 —— 在函数体里改 process.env 已经太晚，
 * env 早就按「什么都没有」解析完了。只能先设变量再动态 import。
 *
 * **为什么这条重要**：升级到「后台可配」之前，所有部署都是靠环境变量配
 * SMTP 与 OAuth 的。回退链一旦断掉（例如读库时把 env 那份忘了），
 * 这些部署升级后会在毫无征兆的情况下失去邮件和第三方登录。
 */

const MAIL_URL = "smtp://env-user:env-pass@localhost:2525";
const GITHUB_ID = "env-gh-id";
const GITHUB_SECRET = "env-gh-secret";

process.env.MAIL_URL = MAIL_URL;
process.env.OAUTH_GITHUB_CLIENT_ID = GITHUB_ID;
process.env.OAUTH_GITHUB_CLIENT_SECRET = GITHUB_SECRET;
process.env.OAUTH_OIDC_NAME = "EnvSSO";

const { buildServer } = await import("../apps/api/src/server.ts");
const { closeDb, db, pingDb } = await import("../apps/api/src/db/client.ts");
const { sql } = await import("drizzle-orm");
const { getSettings } = await import("../apps/api/src/modules/settings/service.ts");

let app;

before(async () => {
  assert.ok(await pingDb(), "测试需要数据库；请先 npm run db:migrate");
  await db.execute(sql.raw("delete from site_settings"));
  app = await buildServer();
  await app.ready();
});

after(async () => {
  await db.execute(sql.raw("delete from site_settings"));
  await app.close();
  await closeDb();
});

test("库里没值时，设置解析结果来自环境变量", async () => {
  const settings = await getSettings();
  assert.equal(settings.mailSmtpUrl, MAIL_URL);
  assert.equal(settings.oauthGithubClientId, GITHUB_ID);
  assert.equal(settings.oauthGithubClientSecret, GITHUB_SECRET);
  assert.equal(settings.oauthOidcName, "EnvSSO", "显示名也走回退");
});

test("回退来的通道算「已配置」，公开配置与登录入口直接可用", async () => {
  const res = await app.inject({ method: "GET", url: "/api/public/config" });
  assert.equal(res.statusCode, 200);
  const config = JSON.parse(res.body);

  assert.equal(config.passwordResetEnabled, true, "有 MAIL_URL 就该能找回密码");
  assert.deepEqual(config.oauthProviders, [{ id: "github", name: "GitHub" }]);
  assert.ok(!JSON.stringify(config).includes(GITHUB_SECRET), "公开配置不许带 client secret");
});

test("回退值不落库：后台看到的是「未配置」", async () => {
  const rows = await db.execute(
    sql.raw("select count(*)::int as n from site_settings where key like 'mail.%' or key like 'login.%'"),
  );
  assert.equal(rows.rows[0].n, 0, "读一次设置不该顺手把 env 值写进库");
});
