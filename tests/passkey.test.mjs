import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, db, pingDb } from "../apps/api/src/db/client.ts";
import { passkeys, users, webauthnChallenges } from "../apps/api/src/db/schema.ts";
import { hashPassword } from "../apps/api/src/lib/password.ts";
import { SESSION_COOKIE } from "../apps/api/src/lib/session.ts";
import { buildServer } from "../apps/api/src/server.ts";

// 通行密钥的协议层测试。
//
// 这里没有真的认证器：不生成密钥对、不签断言。能验的是「协议外壳」——
// 挑战有没有落库、凭据清单会不会跟着已有凭据变、匿名接口会不会泄露账号
// 是否存在、伪造响应会不会被挡在 422/401。密码学校验交给
// @simplewebauthn/server，它有自己的测试，mock 它只会证明 mock 写得对。

const PASSWORD = "test-password-12345";

let app;
let ownerId;
let otherId;
const clients = new Map();
/** 匿名接口发出去的挑战：没有 user_id，清理时只能按挑战值删。 */
const anonymousChallenges = new Set();

function readCookies(response) {
  const raw = response.headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const jar = new Map();
  for (const entry of list) {
    const [pair] = entry.split(";");
    const index = pair.indexOf("=");
    if (index > 0) jar.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
  }
  return jar;
}

function cookieHeader(jar) {
  return [...jar.entries()].map(([name, value]) => name + "=" + value).join("; ");
}

async function login(handle) {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { identifier: handle, password: PASSWORD },
  });
  assert.equal(res.statusCode, 200, handle + " 登录失败：" + res.body);
  const jar = readCookies(res);
  assert.ok(jar.has(SESSION_COOKIE), handle + " 没有拿到会话 cookie");
  const csrf = await app.inject({
    method: "GET",
    url: "/api/csrf-token",
    headers: { cookie: cookieHeader(jar) },
  });
  assert.equal(csrf.statusCode, 200, "取 CSRF 失败：" + csrf.body);
  for (const [name, value] of readCookies(csrf)) jar.set(name, value);
  return { jar, token: JSON.parse(csrf.body).token };
}

async function write(handle, method, url, payload) {
  const { jar, token } = clients.get(handle);
  return app.inject({
    method,
    url,
    payload,
    headers: { cookie: cookieHeader(jar), "x-csrf-token": token },
  });
}

async function read(handle, url) {
  const { jar } = clients.get(handle);
  return app.inject({ method: "GET", url, headers: { cookie: cookieHeader(jar) } });
}

/** 匿名调用一个公开接口；记下挑战值，方便清理。 */
async function anonymous(method, url, payload) {
  const res = await app.inject({ method, url, payload });
  if (res.statusCode === 200) {
    try {
      const challenge = JSON.parse(res.body).options?.challenge;
      if (typeof challenge === "string") anonymousChallenges.add(challenge);
    } catch {
      // 响应体不是预期的 JSON：交给调用方断言，这里不吞。
    }
  }
  return res;
}

async function cleanup() {
  const owned = "(select id from users where left(handle, 3) = 'pk_')";
  await db.execute(sql.raw("delete from passkeys where user_id in " + owned));
  await db.execute(sql.raw("delete from webauthn_challenges where user_id in " + owned));
  await db.execute(
    sql.raw(
      "update users set status = 'deleted', " +
        "handle = 'gone_' || substr(id::text, 1, 16), " +
        "display_name = 'gone_' || substr(id::text, 1, 16), " +
        "email = 'gone_' || substr(id::text, 1, 16) || '@test.invalid' " +
        "where left(handle, 3) = 'pk_'",
    ),
  );
}

before(async () => {
  assert.equal(await pingDb(), true, "数据库连不上");
  app = await buildServer();
  await app.ready();
  await cleanup();

  const passwordHash = await hashPassword(PASSWORD);
  const inserted = await db
    .insert(users)
    .values([
      {
        handle: "pk_owner",
        email: "pk_owner@test.invalid",
        displayName: "钥匙主人",
        passwordHash,
        role: "member",
        trustLevel: 1,
        status: "active",
      },
      {
        handle: "pk_other",
        email: "pk_other@test.invalid",
        displayName: "另一个人",
        passwordHash,
        role: "member",
        trustLevel: 1,
        status: "active",
      },
    ])
    .returning({ id: users.id, handle: users.handle });

  ownerId = inserted.find((row) => row.handle === "pk_owner").id;
  otherId = inserted.find((row) => row.handle === "pk_other").id;

  // 两把已经登记过的凭据：注册的 excludeCredentials 与登录的 allowCredentials
  // 都应该看到它们。这里直接插行，而不是走一遍真实注册。
  await db.insert(passkeys).values([
    {
      userId: ownerId,
      credentialId: "pk_cred_alpha",
      publicKey: "AAAA",
      counter: 0,
      transports: "internal",
      deviceType: "singleDevice",
      backedUp: false,
      name: "笔记本指纹",
    },
    {
      userId: ownerId,
      credentialId: "pk_cred_beta",
      publicKey: "BBBB",
      counter: 0,
      transports: null,
      deviceType: "multiDevice",
      backedUp: true,
      name: "手机",
    },
  ]);

  clients.set("pk_owner", await login("pk_owner"));
  clients.set("pk_other", await login("pk_other"));
});

after(async () => {
  await app.close();
  await cleanup();
  if (anonymousChallenges.size > 0) {
    const values = [...anonymousChallenges].map((value) => "'" + value.replaceAll("'", "''") + "'");
    await db.execute(
      sql.raw(
        "delete from webauthn_challenges where challenge in (" + values.join(", ") + ")",
      ),
    );
  }
  await closeDb();
});

describe("通行密钥注册", () => {
  test("未登录或没有 CSRF 令牌都进不了注册", async () => {
    // 注册这条路不豁免 CSRF：匿名请求先被闸门挡下，根本走不到 requireUser。
    const anonymousRes = await app.inject({
      method: "POST",
      url: "/api/auth/passkey/register/options",
      payload: {},
    });
    assert.equal(anonymousRes.statusCode, 403, anonymousRes.body);
    assert.match(JSON.parse(anonymousRes.body).error.message, /校验/);

    // 带着会话但不带令牌同样被挡：这条纪律说明注册/管理不能被加进豁免名单。
    const { jar } = clients.get("pk_owner");
    const noToken = await app.inject({
      method: "POST",
      url: "/api/auth/passkey/register/options",
      payload: {},
      headers: { cookie: cookieHeader(jar) },
    });
    assert.equal(noToken.statusCode, 403, noToken.body);
  });

  test("注册第一步下发挑战，并把挑战落进表里", async () => {
    const res = await write("pk_owner", "POST", "/api/auth/passkey/register/options");
    assert.equal(res.statusCode, 200, res.body);

    const payload = JSON.parse(res.body);
    assert.ok(payload.options, "没有 options：" + res.body);
    assert.equal(typeof payload.options.challenge, "string");
    assert.ok(payload.options.challenge.length > 0, "挑战是空的");
    assert.equal(payload.options.rp.id.length > 0, true, "rp.id 为空");
    assert.equal(payload.options.user.name, "pk_owner", "userName 用的不是 handle");

    const stored = await db
      .select({ challenge: webauthnChallenges.challenge })
      .from(webauthnChallenges)
      .where(sql`${webauthnChallenges.userId} = ${ownerId} and ${webauthnChallenges.kind} = 'registration'`);
    assert.ok(
      stored.some((row) => row.challenge === payload.options.challenge),
      "挑战没有落库",
    );
  });

  test("已有凭据都出现在 excludeCredentials 里", async () => {
    const res = await write("pk_owner", "POST", "/api/auth/passkey/register/options");
    assert.equal(res.statusCode, 200, res.body);

    const excluded = JSON.parse(res.body).options.excludeCredentials ?? [];
    assert.equal(excluded.length, 2, "凭据数量不对：" + res.body);
    const ids = excluded.map((item) => item.id).sort();
    assert.deepEqual(ids, ["pk_cred_alpha", "pk_cred_beta"]);
    for (const item of excluded) {
      assert.equal(item.type, "public-key");
    }
  });

  test("伪造的注册响应被拒（422），并且挑战已作废", async () => {
    const options = await write("pk_owner", "POST", "/api/auth/passkey/register/options");
    assert.equal(options.statusCode, 200, options.body);

    const forged = {
      response: {
        id: "pk_forged_credential",
        rawId: "pk_forged_credential",
        type: "public-key",
        response: {
          clientDataJSON: "bm90LWEtcmVhbC1jbGllbnQtZGF0YQ",
          attestationObject: "bm90LWEtcmVhbC1hdHRlc3RhdGlvbg",
        },
        clientExtensionResults: {},
      },
      name: "伪造的钥匙",
    };

    const first = await write("pk_owner", "POST", "/api/auth/passkey/register/verify", forged);
    assert.equal(first.statusCode, 422, first.body);

    // 挑战是一次性的：把它清空后再交同一份响应，必须走到「已过期」而不是
    // 再校验一遍。不清空的话这里会命中前面测试留下的另一条待用挑战。
    await db.execute(
      sql`delete from webauthn_challenges where ${webauthnChallenges.userId} = ${ownerId} and ${webauthnChallenges.kind} = 'registration'`,
    );
    const second = await write("pk_owner", "POST", "/api/auth/passkey/register/verify", forged);
    assert.equal(second.statusCode, 422, second.body);
    assert.match(JSON.parse(second.body).error.message, /过期/);
  });
});

describe("通行密钥登录", () => {
  test("匿名可以取登录参数，不存在的账号名也不报错", async () => {
    const res = await anonymous("POST", "/api/auth/passkey/login/options", { handle: "pk_ghost" });
    assert.equal(res.statusCode, 200, res.body);

    const payload = JSON.parse(res.body);
    assert.equal(typeof payload.options.challenge, "string");
    assert.ok(payload.options.challenge.length > 0);
    assert.deepEqual(payload.options.allowCredentials, [], "不存在的账号应回空清单");
  });

  test("已存在但没凭据的账号，与不存在的账号响应形状一致", async () => {
    const ghost = await anonymous("POST", "/api/auth/passkey/login/options", { handle: "pk_ghost" });
    const existing = await anonymous("POST", "/api/auth/passkey/login/options", { handle: "pk_other" });
    assert.equal(ghost.statusCode, 200, ghost.body);
    assert.equal(existing.statusCode, 200, existing.body);

    const ghostBody = JSON.parse(ghost.body).options;
    const existingBody = JSON.parse(existing.body).options;

    assert.deepEqual(Object.keys(existingBody).sort(), Object.keys(ghostBody).sort());
    assert.deepEqual(existingBody.allowCredentials, []);
    assert.deepEqual(ghostBody.allowCredentials, []);
    assert.equal(existingBody.rpId, ghostBody.rpId);
    assert.equal(existingBody.userVerification, "preferred");
  });

  test("没有账号名时不带 allowCredentials，由浏览器自己挑", async () => {
    const res = await anonymous("POST", "/api/auth/passkey/login/options", {});
    assert.equal(res.statusCode, 200, res.body);

    const options = JSON.parse(res.body).options;
    assert.equal(typeof options.challenge, "string");
    assert.equal("allowCredentials" in options, false, "无账号名时不该带清单：" + res.body);
  });

  test("已有凭据的账号会列出自己的凭据", async () => {
    const res = await anonymous("POST", "/api/auth/passkey/login/options", { handle: "pk_owner" });
    assert.equal(res.statusCode, 200, res.body);

    const allowed = JSON.parse(res.body).options.allowCredentials ?? [];
    assert.equal(allowed.length, 2, "凭据数量不对：" + res.body);
    assert.deepEqual(allowed.map((item) => item.id).sort(), ["pk_cred_alpha", "pk_cred_beta"]);
  });

  test("不存在的凭据登录是 401", async () => {
    const res = await anonymous("POST", "/api/auth/passkey/login/verify", {
      response: {
        id: "pk_no_such_credential",
        rawId: "pk_no_such_credential",
        type: "public-key",
        response: {
          clientDataJSON: "bm90LWEtcmVhbC1jbGllbnQtZGF0YQ",
          authenticatorData: "bm90LWEtcmVhbC1hdXRoLWRhdGE",
          signature: "bm90LWEtcmVhbC1zaWduYXR1cmU",
        },
        clientExtensionResults: {},
      },
    });
    assert.equal(res.statusCode, 401, res.body);
    assert.equal(JSON.parse(res.body).error.code, "unauthorized");
  });
});

describe("凭据管理", () => {
  test("未登录取不到列表", async () => {
    const res = await app.inject({ method: "GET", url: "/api/auth/passkeys" });
    assert.equal(res.statusCode, 401, res.body);
  });

  test("列表只回摘要，按创建时间倒序", async () => {
    const res = await read("pk_owner", "/api/auth/passkeys");
    assert.equal(res.statusCode, 200, res.body);

    const list = JSON.parse(res.body);
    assert.ok(Array.isArray(list), "响应不是数组：" + res.body);
    assert.equal(list.length, 2);

    for (const item of list) {
      assert.equal(typeof item.id, "string");
      assert.equal(typeof item.name, "string");
      assert.equal(typeof item.createdAt, "string");
      assert.equal("publicKey" in item, false, "不该把公钥发给前端");
      assert.equal("credentialId" in item, false);
      assert.equal("counter" in item, false);
    }

    const times = list.map((item) => Date.parse(item.createdAt));
    assert.deepEqual(times, [...times].sort((a, b) => b - a), "不是倒序");

    const synced = list.find((item) => item.name === "手机");
    assert.equal(synced.backedUp, true);
    assert.equal(synced.lastUsedAt, null);
  });

  test("改名返回新的摘要；空名字是 422", async () => {
    const list = JSON.parse((await read("pk_owner", "/api/auth/passkeys")).body);
    const target = list.find((item) => item.name === "笔记本指纹");

    const renamed = await write("pk_owner", "PATCH", "/api/auth/passkeys/" + target.id, {
      name: "办公室那台",
    });
    assert.equal(renamed.statusCode, 200, renamed.body);
    assert.equal(JSON.parse(renamed.body).name, "办公室那台");

    const empty = await write("pk_owner", "PATCH", "/api/auth/passkeys/" + target.id, {
      name: "   ",
    });
    assert.equal(empty.statusCode, 422, empty.body);

    const badId = await write("pk_owner", "PATCH", "/api/auth/passkeys/not-a-uuid", {
      name: "随便",
    });
    assert.equal(badId.statusCode, 422, badId.body);
  });

  test("删别人的凭据是 404，删自己的是 204", async () => {
    const list = JSON.parse((await read("pk_owner", "/api/auth/passkeys")).body);
    const target = list.find((item) => item.name === "办公室那台");

    const foreign = await write("pk_other", "DELETE", "/api/auth/passkeys/" + target.id);
    assert.equal(foreign.statusCode, 404, foreign.body);
    assert.equal(JSON.parse(foreign.body).error.code, "not_found");

    // 404 之后那把钥匙必须还在：失败的一次删除不能是「已经删掉了」。
    const still = JSON.parse((await read("pk_owner", "/api/auth/passkeys")).body);
    assert.equal(still.length, 2);

    const own = await write("pk_owner", "DELETE", "/api/auth/passkeys/" + target.id);
    assert.equal(own.statusCode, 204, own.body);

    const remaining = JSON.parse((await read("pk_owner", "/api/auth/passkeys")).body);
    assert.deepEqual(remaining.map((item) => item.name), ["手机"]);
  });
});
