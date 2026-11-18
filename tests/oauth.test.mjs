import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

/**
 * 第三方登录（OAuth）的集成测试。
 *
 * **为什么先设 OAUTH_GITHUB_* 再动态 import**：env.ts 在模块求值时就把
 * process.env 解析成一份普通对象；ESM 的静态 import 会被提升到赋值之前，
 * 那时配置已经读完了，测试再改也回不来。
 *
 * **为什么不联外网**：换 token、取用户资料都在上游那一段，测试里真正要守的是
 * 本地这一段 —— 授权跳转的 URL 形状、绑定/建号的判定顺序、唯一登录方式的解绑保护。
 * 上游资料直接以 OAuthProfile 喂给 service：那正是 HTTP 层与业务层之间的接缝。
 *
 * **为什么解绑要专门测 409**：删掉最后一种登录方式之后，这个账号就再也进不来了；
 * 这种错误一旦放过，用户只有找管理员一条路。
 */

process.env.OAUTH_GITHUB_CLIENT_ID = "oa_test_client";
process.env.OAUTH_GITHUB_CLIENT_SECRET = "oa_test_secret";

const { buildServer } = await import("../apps/api/src/server.ts");
const { closeDb, db, pingDb } = await import("../apps/api/src/db/client.ts");
const { and, eq, sql } = await import("drizzle-orm");
const { hashPassword } = await import("../apps/api/src/lib/password.ts");
const { oauthAccounts, users } = await import("../apps/api/src/db/schema.ts");
const { env } = await import("../apps/api/src/env.ts");
const { linkOrCreateUser } = await import("../apps/api/src/modules/oauth/service.ts");
const { SESSION_COOKIE, rotateSession } = await import("../apps/api/src/lib/session.ts");

let app;

/**
 * 清掉本文件造的数据。
 *
 * 账号一律软删（外键与历史帖子还得指着它），但绑定记录是硬删：
 * oa_ 前缀是本文件专用的上游账号 id，删掉不会碰到别处的数据。
 */
async function cleanup() {
  await db.execute(sql.raw("delete from oauth_accounts where provider_account_id like 'oa\\_%'"));
  await db.execute(
    sql.raw("delete from sessions where user_id in (select id from users where handle like 'oa\\_%')"),
  );
  await db.execute(
    sql.raw(
      "update users set status = 'deleted', " +
        "handle = 'gone_' || substr(id::text, 1, 16), " +
        "display_name = 'gone_' || substr(id::text, 1, 16), " +
        "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
        "where handle like 'oa\\_%'",
    ),
  );
}

before(async () => {
  const reachable = await pingDb();
  assert.ok(reachable, "测试需要数据库；请先 npm run db:migrate");

  app = await buildServer();
  await app.ready();
  await cleanup();
});

after(async () => {
  await cleanup();
  await app.close();
  await closeDb();
});

describe("公开配置", () => {
  test("一个第三方登录都没配时，登录页拿不到按钮", async () => {
    const saved = {
      id: env.OAUTH_GITHUB_CLIENT_ID,
      secret: env.OAUTH_GITHUB_CLIENT_SECRET,
    };
    delete env.OAUTH_GITHUB_CLIENT_ID;
    delete env.OAUTH_GITHUB_CLIENT_SECRET;
    try {
      const res = await app.inject({ method: "GET", url: "/api/public/config" });
      assert.equal(res.statusCode, 200, res.body);
      assert.deepEqual(JSON.parse(res.body).oauthProviders, [], "没配就不该出现任何按钮");
    } finally {
      env.OAUTH_GITHUB_CLIENT_ID = saved.id;
      env.OAUTH_GITHUB_CLIENT_SECRET = saved.secret;
    }
  });

  test("配好 GitHub 之后公开配置里出现 github，且只有它", async () => {
    const res = await app.inject({ method: "GET", url: "/api/public/config" });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(JSON.parse(res.body).oauthProviders, [{ id: "github", name: "GitHub" }]);
  });
});

describe("授权跳转", () => {
  test("start 路由 302 到 GitHub 授权页，client_id 与 state 都在，state cookie 按 provider 独立命名", async () => {
    const res = await app.inject({ method: "GET", url: "/api/auth/oauth/github/start" });
    assert.equal(res.statusCode, 302, res.body);

    const location = res.headers.location;
    assert.ok(typeof location === "string", "302 必须带 Location");
    const url = new URL(location);
    assert.equal(url.origin, "https://github.com");
    assert.equal(url.pathname, "/login/oauth/authorize");
    assert.equal(url.searchParams.get("client_id"), "oa_test_client");
    assert.ok(url.searchParams.get("state"), "state 是回调时校验来源的唯一凭据");

    const raw = res.headers["set-cookie"];
    const joined = Array.isArray(raw) ? raw.join("; ") : String(raw ?? "");
    assert.match(joined, /oauth2_state_github=/, "state 要落到按 provider 区分的 cookie 里");
  });

  test("没配置的 provider 回调回 400，而不是 404", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/auth/oauth/gitlab/callback?code=x&state=y",
    });
    assert.equal(res.statusCode, 400, res.body);
    assert.equal(JSON.parse(res.body).error.code, "validation_failed");
  });
});

describe("绑定与建号", () => {
  test("首次登录建号：没有密码、邮箱直接标已验证、handle 归一到小写", async () => {
    const result = await linkOrCreateUser({
      provider: "github",
      profile: {
        providerAccountId: "oa_first_1",
        login: "OA_First.User",
        displayName: "OA 首登",
        email: "oa_first@test.invalid",
        emailVerified: true,
      },
    });
    assert.equal(result.outcome, "created");

    const [user] = await db
      .select({
        handle: users.handle,
        displayName: users.displayName,
        email: users.email,
        passwordHash: users.passwordHash,
        emailVerifiedAt: users.emailVerifiedAt,
      })
      .from(users)
      .where(eq(users.id, result.userId));
    assert.ok(user, "应该建出了账号");
    assert.equal(user.handle, "oa_firstuser");
    assert.equal(user.displayName, "OA 首登");
    assert.equal(user.email, "oa_first@test.invalid");
    assert.equal(user.passwordHash, null, "OAuth 建的账号不该有密码");
    assert.ok(user.emailVerifiedAt, "上游声明已验证，就该直接写 verified_at");

    const bindings = await db
      .select({ id: oauthAccounts.id })
      .from(oauthAccounts)
      .where(eq(oauthAccounts.providerAccountId, "oa_first_1"));
    assert.equal(bindings.length, 1);
  });

  test("同一个第三方账号再次登录：复用同一个用户，不重复建绑定", async () => {
    const profile = {
      providerAccountId: "oa_reuse_1",
      login: "oa_reuse",
      displayName: "OA 复用",
      email: "oa_reuse@test.invalid",
      emailVerified: true,
    };
    const first = await linkOrCreateUser({ provider: "github", profile });
    const second = await linkOrCreateUser({
      provider: "github",
      profile: { ...profile, login: "oa_reuse_renamed", displayName: "OA 改名" },
    });

    assert.equal(second.outcome, "login");
    assert.equal(second.userId, first.userId, "绑定认的是上游 id，不是登录名");

    const bindings = await db
      .select({ id: oauthAccounts.id })
      .from(oauthAccounts)
      .where(
        and(
          eq(oauthAccounts.provider, "github"),
          eq(oauthAccounts.providerAccountId, "oa_reuse_1"),
        ),
      );
    assert.equal(bindings.length, 1);
  });

  test("上游已验证的邮箱已被站内账号占用时，绑定到那个账号", async () => {
    const passwordHash = await hashPassword("oa-holder-pass-12345");
    const [holder] = await db
      .insert(users)
      .values({
        handle: "oa_holder",
        displayName: "OA 占位",
        email: "oa_holder@test.invalid",
        passwordHash,
      })
      .returning({ id: users.id });

    const result = await linkOrCreateUser({
      provider: "github",
      profile: {
        providerAccountId: "oa_holder_gh",
        login: "oa_holder_github",
        displayName: "OA GitHub",
        email: "oa_holder@test.invalid",
        emailVerified: true,
      },
    });

    assert.equal(result.outcome, "login");
    assert.equal(result.userId, holder.id, "同邮箱已验证就该认回既有账号");

    const sameEmail = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, "oa_holder@test.invalid"));
    assert.equal(sameEmail.length, 1, "不该再建出第二个同邮箱账号");
  });

  test("上游没声明邮箱已验证：不碰同邮箱的站内账号，也不建号", async () => {
    const passwordHash = await hashPassword("oa-unv-pass-12345");
    await db.insert(users).values({
      handle: "oa_unv_holder",
      displayName: "OA 未验占位",
      email: "oa_unverified@test.invalid",
      passwordHash,
    });

    await assert.rejects(
      linkOrCreateUser({
        provider: "github",
        profile: {
          providerAccountId: "oa_unv_gh",
          login: "oa_unv",
          displayName: null,
          email: "oa_unverified@test.invalid",
          emailVerified: false,
        },
      }),
      (error) => {
        assert.equal(error.name, "OAuthLinkError");
        assert.equal(error.code, "no_email");
        return true;
      },
    );

    const bindings = await db
      .select({ id: oauthAccounts.id })
      .from(oauthAccounts)
      .where(eq(oauthAccounts.providerAccountId, "oa_unv_gh"));
    assert.deepEqual(bindings, [], "未验证的邮箱不能拿来认领账号");
  });

  test("上游连邮箱都没给：报 no_email，绝不伪造地址", async () => {
    await assert.rejects(
      linkOrCreateUser({
        provider: "github",
        profile: {
          providerAccountId: "oa_noemail_1",
          login: "oa_noemail",
          displayName: "OA 无邮箱",
          email: null,
          emailVerified: false,
        },
      }),
      (error) => {
        assert.equal(error.code, "no_email");
        return true;
      },
    );
  });
});

describe("解绑", () => {
  test("唯一的登录方式不能解绑：409 说清原因；补上密码后同一请求通过", async () => {
    const created = await linkOrCreateUser({
      provider: "github",
      profile: {
        providerAccountId: "oa_unbind_1",
        login: "oa_unbind",
        displayName: "OA 解绑",
        email: "oa_unbind@test.invalid",
        emailVerified: true,
      },
    });
    assert.equal(created.outcome, "created");

    const session = await rotateSession(undefined, created.userId, { userAgent: "node-test" });
    const jar = { [SESSION_COOKIE]: session.id };

    const tokenRes = await app.inject({ method: "GET", url: "/api/csrf-token", cookies: jar });
    assert.equal(tokenRes.statusCode, 200, tokenRes.body);
    for (const cookie of tokenRes.cookies) jar[cookie.name] = cookie.value;
    const token = JSON.parse(tokenRes.body).token;

    const list = await app.inject({ method: "GET", url: "/api/auth/oauth/accounts", cookies: jar });
    assert.equal(list.statusCode, 200, list.body);
    const accounts = JSON.parse(list.body).accounts;
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].provider, "github");
    assert.equal(accounts[0].name, "GitHub");
    assert.ok(accounts[0].createdAt, "绑定时间要给设置页显示");

    const unbind = () =>
      app.inject({
        method: "DELETE",
        url: "/api/auth/oauth/accounts/github",
        cookies: jar,
        headers: { "x-csrf-token": token },
      });

    const blocked = await unbind();
    assert.equal(blocked.statusCode, 409, blocked.body);
    assert.equal(JSON.parse(blocked.body).error.message, "这是你唯一的登录方式");

    await db
      .update(users)
      .set({ passwordHash: await hashPassword("oa-unbind-pass-12345") })
      .where(eq(users.id, created.userId));

    const ok = await unbind();
    assert.equal(ok.statusCode, 204, ok.body);

    const empty = await app.inject({ method: "GET", url: "/api/auth/oauth/accounts", cookies: jar });
    assert.deepEqual(JSON.parse(empty.body).accounts, []);
  });

  test("没有登录时列不出绑定", async () => {
    const res = await app.inject({ method: "GET", url: "/api/auth/oauth/accounts" });
    assert.equal(res.statusCode, 401);
  });
});
