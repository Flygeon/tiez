import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { conflict, forbidden, notFound, unauthorized, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { findUserById, findUserByIdentifier } from "../auth/repo.ts";
import { getSettings } from "../settings/service.ts";
import { me, type PublicUser } from "../auth/service.ts";
import type {
  PasskeyLoginOptionsInput,
  PasskeyLoginVerifyInput,
  PasskeyRegistrationVerifyInput,
} from "./schema.ts";
import {
  consumeChallenge,
  deletePasskey,
  findPasskeyByCredentialId,
  insertChallenge,
  insertPasskey,
  listPasskeys,
  touchPasskey,
  updatePasskeyName,
  type PasskeyRow,
} from "./repo.ts";

/**
 * 通行密钥的业务逻辑。
 *
 * 三层职责分得很硬：repo 只读写行，这里只做流程与判断，密码学校验全部交给
 * @simplewebauthn/server。自己实现一遍 COSE 解析或签名校验，只会在下一次
 * 规范更新时变成一个「看起来还能用」的漏洞。
 *
 * 两个贯穿全文件的原则：
 *   1. 挑战用一次就作废 —— 不核销等于留了一个可重放的断言。
 *   2. 起步接口（options）不透露账号是否存在 —— 它不需要登录，是外人能直接
 *      试的第一道口子。
 */

/** 挑战的有效期。够用户摸一下指纹，又短到来不及被抓包重放。 */
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

/** 用户没起名字时列表里显示的默认名。 */
const DEFAULT_PASSKEY_NAME = "通行密钥";

/** passkeys.name 是 varchar(64)：超长的名字落库会报错，入口处截断。 */
const NAME_MAX_LENGTH = 64;

/** passkeys.transports 是 varchar(128)：认证器报的传输方式拼起来不能超长。 */
const TRANSPORTS_MAX_LENGTH = 128;

/**
 * 对外暴露的通行密钥视图。
 *
 * 不含 credentialId / publicKey / counter：设置页只需要「怎么称呼它、什么时候
 * 加的、最近用过没有」。把公钥发给前端没有任何用处，只会多一个被复制的地方。
 */
export interface PasskeySummary {
  id: string;
  name: string;
  deviceType: string;
  backedUp: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
}

function toSummary(row: PasskeyRow): PasskeySummary {
  return {
    id: row.id,
    name: row.name,
    deviceType: row.deviceType,
    backedUp: row.backedUp,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
  };
}

function transportsOf(row: PasskeyRow): string[] | undefined {
  if (!row.transports) return undefined;
  const list = row.transports.split(",").filter((item) => item.length > 0);
  return list.length > 0 ? list : undefined;
}

function challengeExpiry(): Date {
  return new Date(Date.now() + CHALLENGE_TTL_MS);
}

/**
 * 名字归一化。
 *
 * 空名字落成默认名而不是回 422：用户在设置页点「添加」时往往只想先把凭据绑上，
 * 为必填一个名字而中断这次注册，等于把一步操作拆成两步。
 */
function normalizeName(raw: string | undefined): string {
  const name = (raw ?? "").trim();
  if (name.length === 0) return DEFAULT_PASSKEY_NAME;
  return name.slice(0, NAME_MAX_LENGTH);
}

/** Postgres 唯一索引冲突。并发注册同一条凭据时唯一索引是最后一道闸。 */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "23505"
  );
}

/**
 * 通行密钥的三个 RP 参数。
 *
 * 它们必须与实际访问的域名一致：rpID 是域名后缀，origin 连端口都要一致。
 * 换域名等于换身份，旧凭据全部失效 —— 所以这三项放在后台可改，
 * 改之前页面会提示这一后果。
 */
async function rpParams(): Promise<{ rpId: string; rpName: string; origin: string }> {
  const settings = await getSettings();
  return {
    rpId: settings.webauthnRpId,
    rpName: settings.webauthnRpName,
    origin: settings.webauthnOrigin,
  };
}

/**
 * 注册第一步：给浏览器一份创建凭据的参数。
 *
 * excludeCredentials 里带上已有凭据：不然用户会在同一个认证器上反复注册出
 * 一堆指向同一把钥匙的条目，自己都分不清哪条是哪条。
 */
export async function passkeyRegistrationOptions(
  user: SessionUser,
): Promise<{ options: PublicKeyCredentialCreationOptionsJSON }> {
  const existing = await listPasskeys(user.id);
  const rp = await rpParams();

  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpId,
    userName: user.handle,
    userDisplayName: user.displayName,
    // userID 是 WebAuthn 层面的用户标识：用它反查账号会绑死在 id 上，
    // 改用户名不会让已有凭据失效。
    userID: new TextEncoder().encode(user.id),
    timeout: 60_000,
    attestationType: "none",
    excludeCredentials: existing.map((row) => {
      const transports = transportsOf(row);
      return { id: row.credentialId, ...(transports ? { transports } : {}) };
    }),
  });

  await insertChallenge({
    challenge: options.challenge,
    kind: "registration",
    userId: user.id,
    expiresAt: challengeExpiry(),
  });

  return { options };
}

/**
 * 注册第二步：核对浏览器交回来的凭据并落库。
 *
 * 失败一律 422：这些错误全部来自「这次注册没走完」（挑战过期、用户取消、
 * 浏览器给的 attestation 对不上），重来一次就能解决。用 401 会让前端以为
 * 自己掉登录了。
 */
export async function registerPasskey(
  user: SessionUser,
  input: PasskeyRegistrationVerifyInput,
): Promise<PasskeySummary> {
  const expectedChallenge = await consumeChallenge("registration", user.id);
  if (expectedChallenge === null) {
    throw validationFailed("注册请求已过期，请重新开始");
  }

  const rp = await rpParams();

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      // 形状已由 zod 校验过；这里只是把它交给库做密码学校验。
      response: input.response as unknown as Parameters<
        typeof verifyRegistrationResponse
      >[0]["response"],
      expectedChallenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpId,
    });
  } catch {
    // 库对畸形的 attestation 是抛错而不是回 verified:false —— 两种都要回同一句话，
    // 否则错误文案会变成「你的浏览器在发什么」的探测器。
    throw validationFailed("浏览器返回的凭据无法校验，请重试");
  }

  if (!verification.verified) {
    throw validationFailed("浏览器返回的凭据无法校验，请重试");
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;

  if (await findPasskeyByCredentialId(credential.id)) {
    throw conflict("这个通行密钥已经添加过了");
  }

  const transports = credential.transports?.join(",").slice(0, TRANSPORTS_MAX_LENGTH);

  try {
    const row = await insertPasskey({
      userId: user.id,
      credentialId: credential.id,
      publicKey: isoBase64URL.fromBuffer(credential.publicKey),
      counter: credential.counter,
      transports: transports && transports.length > 0 ? transports : null,
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
      name: normalizeName(input.name),
    });
    return toSummary(row);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict("这个通行密钥已经添加过了");
    throw error;
  }
}

/**
 * 登录第一步：给浏览器一份认证参数。
 *
 * 传了账号就把它名下的凭据列出来（浏览器据此只弹那几把钥匙）；没传就是
 * 「无用户名登录」，由浏览器让用户自己选。两种情况都可能是空清单 ——
 * **查不到账号时也必须回空清单而不是 404**，否则这个接口就成了
 * 「哪些用户名在这里注册过」的查询接口。
 */
export async function passkeyLoginOptions(
  input: PasskeyLoginOptionsInput,
): Promise<{ options: PublicKeyCredentialRequestOptionsJSON }> {
  const identifier = (input.handle ?? "").trim();

  let userId: string | null = null;
  let allowCredentials: { id: string; transports?: string[] }[] | undefined;

  if (identifier.length > 0) {
    // 登录页那一个输入框同时收用户名与邮箱，这里跟着用同一个查找入口。
    const row = await findUserByIdentifier(identifier);
    if (row && row.status !== "deleted") {
      userId = row.id;
      const own = await listPasskeys(row.id);
      allowCredentials = own.map((item) => {
        const transports = transportsOf(item);
        return { id: item.credentialId, ...(transports ? { transports } : {}) };
      });
    } else {
      allowCredentials = [];
    }
  }

  const rp = await rpParams();

  const options = await generateAuthenticationOptions({
    rpID: rp.rpId,
    userVerification: "preferred",
    ...(allowCredentials ? { allowCredentials } : {}),
  });

  await insertChallenge({
    challenge: options.challenge,
    kind: "authentication",
    userId,
    expiresAt: challengeExpiry(),
  });

  return { options };
}

/**
 * 登录第二步：校验断言并决定是谁。
 *
 * 这里**不建会话**：会话要由路由用 rotateSession 建，它才拿得到浏览器里那条
 * 旧会话 id。凭据本身只证明「你持有这把钥匙」，不负责把旧会话作废。
 */
export async function passkeyLogin(
  input: PasskeyLoginVerifyInput,
): Promise<{ user: PublicUser }> {
  const credentialId = input.response.id;
  const passkey = await findPasskeyByCredentialId(credentialId);

  // 凭据不存在与断言不合格回同一句话：区分它们等于告诉试的人「这条 id 是对的」。
  if (!passkey) throw unauthorized("通行密钥无法验证，请重试");

  const expectedChallenge = await consumeChallenge("authentication", passkey.userId);
  if (expectedChallenge === null) {
    throw unauthorized("登录请求已过期，请重试");
  }

  const rp = await rpParams();

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: input.response as unknown as Parameters<
        typeof verifyAuthenticationResponse
      >[0]["response"],
      expectedChallenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpId,
      credential: {
        id: passkey.credentialId,
        publicKey: isoBase64URL.toBuffer(passkey.publicKey),
        counter: passkey.counter,
        ...(transportsOf(passkey) ? { transports: transportsOf(passkey) } : {}),
      },
    });
  } catch {
    throw unauthorized("通行密钥无法验证，请重试");
  }

  if (!verification.verified) {
    throw unauthorized("通行密钥无法验证，请重试");
  }

  const { authenticationInfo } = verification;

  /**
   * 计数器回退 = 同一把钥匙被复制到了另一台设备上（签名私钥克隆）。
   *
   * 两个例外必须放行：
   *   - 同步型凭据（backedUp，iCloud 钥匙串 / 密码管理器）计数器恒为 0；
   *   - 有些认证器压根不实现计数器，0 -> 0 是常态。
   * 把这两类卡死，代价是这些用户永远登不进来，而收益是零。
   */
  if (!passkey.backedUp && authenticationInfo.newCounter !== 0) {
    if (authenticationInfo.newCounter <= passkey.counter) {
      throw unauthorized("通行密钥无法验证，请重试");
    }
  }

  const row = await findUserById(passkey.userId);
  if (!row) throw unauthorized("请重新登录");

  // 已注销的账号即使还留着凭据也不能登进来（凭据是注销前加的）。
  if (row.status === "deleted") throw forbidden("这个账号已注销");

  // 计数器与「上次使用」只在验证通过后更新：失败的尝试不该改动凭据状态。
  await touchPasskey(passkey.id, authenticationInfo.newCounter);

  // 禁言的人可以登录、可以读帖，只是写不了内容 —— 与密码登录一致。
  return { user: await me(passkey.userId) };
}

export async function listPasskeysOf(userId: string): Promise<PasskeySummary[]> {
  const rows = await listPasskeys(userId);
  return rows.map(toSummary);
}

/**
 * 改名。
 *
 * 传入的 id 不在这个人名下时回 404 而不是 403：403 等于确认「这条 id 存在，
 * 只是不是你的」，那是一个可用来枚举别人凭据的差异。
 */
export async function renamePasskey(
  userId: string,
  id: string,
  name: string,
): Promise<PasskeySummary> {
  const row = await updatePasskeyName(userId, id, name.slice(0, NAME_MAX_LENGTH));
  if (!row) throw notFound("通行密钥不存在");
  return toSummary(row);
}

/** 删除。删掉最后一把钥匙时账号仍然可以用密码登录——这里不做「至少保留一把」的限制。 */
export async function removePasskey(userId: string, id: string): Promise<void> {
  const removed = await deletePasskey(userId, id);
  if (!removed) throw notFound("通行密钥不存在");
}
