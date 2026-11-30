import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { boards, users } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { buildServer } from "../apps/api/src/server.ts";

/** 站点设置与后台权限：设置校验失效会假保存，权限映射错会让人静默拿到后台入口。 */

const PASSWORD = "test-password-12345";

const accounts = [
  { handle: "s_admin", role: "admin", trust: 3, id: "" },
  { handle: "s_mod", role: "moderator", trust: 3, id: "" },
  { handle: "s_member", role: "member", trust: 0, id: "" },
];

let app;
let boardId = "";
const jars = new Map();
const csrfTokens = new Map();

function cookiesOf(handle) {
  const jar = jars.get(handle);
  assert.ok(jar, "没有 " + handle + " 的会话");
  return jar;
}

/** 写请求：cookie 里必须同时有会话与 CSRF secret，另带 x-csrf-token。 */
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
  return app.inject({
    method: "GET",
    url,
    ...(handle ? { cookies: cookiesOf(handle) } : {}),
  });
}

/** 用管理员身份改一组设置项，返回解析后的响应。 */
async function setSettings(values) {
  const res = await write("s_admin", "PUT", "/api/admin/settings", { values });
  return res;
}

/** 改设置并要求成功，失败时带上响应体，免得只看到 422 不知道哪一项。 */
async function setSettingsOk(values) {
  const res = await setSettings(values);
  assert.equal(res.statusCode, 200, "改设置失败：" + res.body);
  return JSON.parse(res.body);
}

/** 清场：先清引用用户的表（posts.author_id 是 restrict），再软删账号，最后清空 site_settings。 */
async function cleanup() {
  const uid = "(select id from users where handle like 's\\_%')";
  await db.execute(sql.raw("delete from admin_privilege_grants where user_id in " + uid));
  await db.execute(sql.raw("delete from posts where author_id in " + uid));
  await db.execute(sql.raw("delete from threads where author_id in " + uid));
  await db.execute(sql.raw("delete from reactions where user_id in " + uid));
  await db.execute(sql.raw("delete from subscriptions where user_id in " + uid));
  await db.execute(sql.raw("delete from notifications where user_id in " + uid));
  await db.execute(sql.raw("delete from entries where created_by in " + uid));
  await db.execute(sql.raw("delete from site_settings"));
  await db.execute(sql.raw(
    "update users set status = 'deleted', " +
    "handle = 'gone_' || substr(id::text, 1, 16), " +
    "display_name = 'gone_' || substr(id::text, 1, 16), " +
    "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
    "where handle like 's\\_%'"
  ));
}

before(async () => {
  const reachable = await pingDb();
  assert.ok(reachable, "测试需要数据库；请先 npm run db:migrate");

  app = await buildServer();
  await app.ready();
  await cleanup();

  const boardRows = await db.select({ id: boards.id }).from(boards).limit(1);
  boardId = boardRows[0]?.id ?? "";
  assert.ok(boardId, "测试需要至少一个板块；请先 npm run db:seed");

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
    assert.ok(jar.tiez_session, account.handle + " 没有拿到会话 cookie");
    jars.set(account.handle, jar);

    const tokenRes = await app.inject({ method: "GET", url: "/api/csrf-token", cookies: jar });
    assert.equal(tokenRes.statusCode, 200);
    for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
    csrfTokens.set(account.handle, JSON.parse(tokenRes.body).token);
  }
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("公开配置", () => {
  test("不登录也能拿到站点标题与注册开关", async () => {
    const res = await read(null, "/api/public/config");
    assert.equal(res.statusCode, 200);
    const config = JSON.parse(res.body);
    assert.equal(typeof config.siteTitle, "string");
    assert.ok(config.siteTitle.length > 0, "站点标题不该是空的");
    assert.equal(typeof config.siteDescription, "string");
    assert.equal(config.registrationEnabled, true, "默认应允许注册");
    assert.equal(config.registrationMode, "open");
    // 公开接口只给页面渲染要用的那几项：多给的每一项都是没必要的暴露面。
    assert.deepEqual(Object.keys(config).sort(), [
      "avatarAllowExternal",
      "avatarFormats",
      "avatarMaxSizeKb",
      "checkInBase",
      "checkInEnabled",
      "checkInStreakBonus",
      "currencyDefaultCode",
      "currencyEnabled",
      "emailVerificationRequired",
      "faviconUrl",
      "footerColumns",
      "footerCopyright",
      "footerHtml",
      "footerScope",
      "footerSocial",
      "handleChangeEnabled",
      "logoUrl",
      "navMenu",
      "oauthProviders",
      "passwordResetEnabled",
      "railVisible",
      "registrationEnabled",
      "registrationMode",
      "rewardEnabled",
      "rewardMax",
      "rewardMin",
      "siteDescription",
      "siteKeywords",
      "siteTitle",
      "siteUrl",
    ]);
  });
});

describe("站点设置：读", () => {
  test("未登录 401，维护者 403，管理员可读", async () => {
    const anonymous = await read(null, "/api/admin/settings");
    assert.equal(anonymous.statusCode, 401);

    const moderator = await read("s_mod", "/api/admin/settings");
    assert.equal(moderator.statusCode, 403, "维护者不该能进站点设置");

    const admin = await read("s_admin", "/api/admin/settings");
    assert.equal(admin.statusCode, 200);
    const payload = JSON.parse(admin.body);
    assert.ok(Array.isArray(payload.catalog), "要带目录，前端据此渲染表单");
    // 断言目录与设置值一一对应，不是某个魔法数字；新增设置项时只改这里。
    assert.equal(Object.keys(payload.settings).length, payload.catalog.length);
    assert.ok(Array.isArray(payload.categories), "分组名也要由后端给，前端不许另写一份");
    for (const definition of payload.catalog) {
      assert.ok(definition.key, "目录项要有 key");
      assert.ok(definition.label, "目录项要有给用户看的标签");
      assert.ok(
        ["string", "boolean", "integer", "enum", "secret"].includes(definition.type),
      );
      assert.ok(definition.category, "每项都要有分组，否则后台面板无从归类");
      assert.ok(definition.key in payload.settings, "每个目录项都要有当前值");
      if (definition.type === "secret") {
        assert.equal(payload.settings[definition.key], "", "敏感项不许原样回显");
        assert.ok(payload.secrets[definition.key], "敏感项要带上配置状态");
      }
    }
    assert.equal(payload.settings["content.minPostLength"], 2);
    assert.equal(payload.settings["registration.mode"], "open");
  });
});

describe("站点设置：写", () => {
  test("未知设置项被拒", async () => {
    const res = await setSettings({ "site.nope": 1 });
    assert.equal(res.statusCode, 422);
  });

  test("越界的整数值被拒", async () => {
    const res = await setSettings({ "content.entryMinTrust": 9 });
    assert.equal(res.statusCode, 422, "信任等级只到 4");
  });

  test("跨字段校验：最少字数不能大于最多字数", async () => {
    const res = await setSettings({ "content.minPostLength": 70000 });
    assert.equal(res.statusCode, 422);

    // 失败后必须一个字都没写进去：读回来的还是默认值。
    const payload = JSON.parse((await read("s_admin", "/api/admin/settings")).body);
    assert.equal(payload.settings["content.minPostLength"], 2);
  });

  test("关掉首页右栏，公开配置跟着变 false，改回后恢复", async () => {
    await setSettingsOk({ "site.railVisible": false });
    const off = JSON.parse((await read(null, "/api/public/config")).body);
    assert.equal(off.railVisible, false, "前台靠这一项决定渲染不渲染 aside");

    await setSettingsOk({ "site.railVisible": true });
    const on = JSON.parse((await read(null, "/api/public/config")).body);
    assert.equal(on.railVisible, true);
  });

  test("没存过这一项时按显示处理（历史站点行为不变）", async () => {
    // 删行 = 回到默认。库里没有这一项时不能变成「隐藏」，否则升级后所有站点右栏凭空消失。
    await db.execute(sql.raw("delete from site_settings where key = 'site.railVisible'"));
    const config = JSON.parse((await read(null, "/api/public/config")).body);
    assert.equal(config.railVisible, true);
  });

  test("改站点标题，公开配置立刻反映", async () => {
    await setSettingsOk({ "site.title": "Tiez 测试站" });
    const config = JSON.parse((await read(null, "/api/public/config")).body);
    assert.equal(config.siteTitle, "Tiez 测试站");

    await setSettingsOk({ "site.title": "Tiez" });
    const back = JSON.parse((await read(null, "/api/public/config")).body);
    assert.equal(back.siteTitle, "Tiez");
  });

  test("正文上限生效：调高最少字数后短正文被拒，调回后可以发", async () => {
    await setSettingsOk({ "content.minPostLength": 10 });

    const tooShort = await write("s_member", "POST", "/api/threads", {
      boardId,
      title: "设置项测试主题",
      bodyHtml: "<p>短</p>",
      tags: [],
    });
    assert.equal(tooShort.statusCode, 422, "正文只有 1 个字，应被拒");

    await setSettingsOk({ "content.minPostLength": 2 });

    const ok = await write("s_member", "POST", "/api/threads", {
      boardId,
      title: "设置项测试主题二",
      bodyHtml: "<p>这次够长了。</p>",
      tags: [],
    });
    assert.equal(ok.statusCode, 201, "调回默认值后应能正常发帖：" + ok.body);
  });

  test("关闭注册后注册接口 403，公开配置同步", async () => {
    await setSettingsOk({ "registration.mode": "closed" });

    const res = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        handle: "s_newbie",
        displayName: "s_newbie",
        email: "s_newbie@test.invalid",
        password: PASSWORD,
      },
    });
    assert.equal(res.statusCode, 403);
    assert.ok(res.body.includes("注册"), "拒绝理由要指向注册关闭，而不是格式错误");

    const config = JSON.parse((await read(null, "/api/public/config")).body);
    assert.equal(config.registrationEnabled, false);
    assert.equal(config.registrationMode, "closed");

    // 仅邀请是第三种状态：同样发不出注册，但话术要指向「邀请」而不是「关闭」。
    await setSettingsOk({ "registration.mode": "invitation" });
    const invited = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        handle: "s_newbie2",
        displayName: "s_newbie2",
        email: "s_newbie2@test.invalid",
        password: PASSWORD,
      },
    });
    // 仅邀请模式返回 422 而非 403：缺的是邀请码字段，话术要指出补什么。
    assert.equal(invited.statusCode, 422);
    assert.ok(invited.body.includes("邀请"), "仅邀请模式要说明需要邀请，而不是说站点关了");

    await setSettingsOk({ "registration.mode": "open" });
  });

  test("改动留下审计记录", async () => {
    await setSettingsOk({ "site.description": "审计用描述" });
    const rows = await db.execute(sql.raw(
      "select count(*)::int as n from audit_logs where action = 'settings.update'"
    ));
    assert.ok(Number(rows.rows[0].n) > 0, "改设置必须留痕");
    await setSettingsOk({ "site.description": "Tiez 论坛的最新主题" });
  });
});

describe("后台权限：授予", () => {
  test("只有管理员能读权限面板", async () => {
    const moderator = await read("s_mod", "/api/admin/privileges");
    assert.equal(moderator.statusCode, 403);

    const admin = await read("s_admin", "/api/admin/privileges");
    assert.equal(admin.statusCode, 200);
    const payload = JSON.parse(admin.body);
    assert.equal(payload.privileges.length, 5);
    assert.ok(payload.selfId, "要告诉前端哪一行是自己，否则会把自己锁在门外");

    // 默认只列维护者与管理员：全站成员不该出现在第一屏。
    assert.ok(payload.users.some((user) => user.handle === "s_admin"));
    assert.ok(payload.users.some((user) => user.handle === "s_mod"));
    assert.ok(!payload.users.some((user) => user.handle === "s_member"));

    // 搜一下就能把普通成员捞出来 —— 否则给他单独开一项权限只能靠提角色。
    const searched = JSON.parse((await read("s_admin", "/api/admin/privileges?q=s_member")).body);
    const mine = searched.users.find((user) => user.handle === "s_member");
    assert.ok(mine, "搜索要能定位到普通成员");
    assert.deepEqual(mine.grants, []);
  });

  test("把 admin:users 授给普通成员后，他只能进成员管理", async () => {
    const member = accounts.find((account) => account.handle === "s_member");

    const granted = await write("s_admin", "PUT", "/api/admin/privileges/" + member.id, {
      grants: ["admin:users"],
    });
    assert.equal(granted.statusCode, 200, granted.body);
    assert.deepEqual(JSON.parse(granted.body).grants, ["admin:users"]);

    // 有 admin:users：可以看成员列表。
    const users1 = await read("s_member", "/api/admin/users");
    assert.equal(users1.statusCode, 200, "被授予 admin:users 后应能看成员列表");

    // 没有 admin:settings / admin:privileges：这两条必须还是 403。
    const settings1 = await read("s_member", "/api/admin/settings");
    assert.equal(settings1.statusCode, 403, "只授了成员管理，不能改站点设置");
    const privileges1 = await read("s_member", "/api/admin/privileges");
    assert.equal(privileges1.statusCode, 403, "只授了成员管理，不能改权限");

    // 能力清单要跟着变，前端侧栏靠它决定显示哪些入口。
    const me = JSON.parse((await read("s_member", "/api/auth/me")).body);
    assert.ok(me.user.capabilities.includes("admin_access"), "能力里要有进后台的通行证");
    assert.ok(me.user.capabilities.includes("admin:users"));
    assert.ok(!me.user.capabilities.includes("manage_boards"), "普通成员不该拿到管理板块");

    // 收回后立刻失效 —— 权限来自库，不来自会话快照。
    const revoked = await write("s_admin", "PUT", "/api/admin/privileges/" + member.id, {
      grants: [],
    });
    assert.equal(revoked.statusCode, 200);
    const users2 = await read("s_member", "/api/admin/users");
    assert.equal(users2.statusCode, 403, "收回后应立刻拒绝");
  });

  test("未知权限键被拒，且不会写进库", async () => {
    const member = accounts.find((account) => account.handle === "s_member");
    const res = await write("s_admin", "PUT", "/api/admin/privileges/" + member.id, {
      grants: ["admin:everything"],
    });
    assert.equal(res.statusCode, 422);

    const payload = JSON.parse((await read("s_admin", "/api/admin/privileges?q=s_member")).body);
    const mine = payload.users.find((user) => user.handle === "s_member");
    assert.deepEqual(mine.grants, []);
  });

  test("维护者仍然进不了后台任何一条路由", async () => {
    for (const url of ["/api/admin/users", "/api/admin/boards", "/api/admin/settings", "/api/admin/privileges"]) {
      const res = await read("s_mod", url);
      assert.equal(res.statusCode, 403, url + " 应拒绝维护者");
    }
  });
});
