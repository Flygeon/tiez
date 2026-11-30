import { conflict, forbidden, notFound, unauthorized, validationFailed } from "../../lib/errors.ts";
import { hashPassword, verifyPassword } from "../../lib/password.ts";
import { createSession } from "../../lib/session.ts";
import {
  deleteOtherSessions,
  deleteSessionsOfUser,
  emailExists,
  findUserById,
  findUserByIdentifier,
  findUserByEmail,
  handleExists,
  insertUser,
  listSessions,
  markEmailVerified,
  revokeSession as revokeSessionRow,
  updatePasswordHash,
  updateProfile,
  type UserCredentialRow,
} from "./repo.ts";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { emailChanges } from "../../db/schema.ts";
import { env } from "../../env.ts";
import {
  PASSWORD_RESET_TTL_MS,
  consumeAuthToken,
  consumeEmailCode,
  issueAuthToken,
  issueEmailCode,
} from "../mail/tokens.ts";
import { sendMail } from "../mail/transport.ts";
import type { ChangePasswordInput, LoginInput, RegisterInput, UpdateProfileInput } from "./schema.ts";
import { ADMIN_PRIVILEGE_KEYS, GROUP_PERMISSION_KEYS } from "../admin/privileges.ts";
import { listGrants } from "../admin/privileges-repo.ts";
import { getSettings } from "../settings/service.ts";
import {
  consumeInvitationCode,
  recordInvitationUse,
  releaseInvitationUse,
} from "../invitations/service.ts";

/** 账号业务逻辑：对外一律只说「用户名或密码不正确」，不区分账号不存在与密码错 */

export interface PublicUser {
  id: string;
  handle: string;
  displayName: string;
  /** null = 还没绑定邮箱。 */
  email: string | null;
  role: string;
  status: string;
  trustLevel: number;
  bio: string | null;
  avatarUrl: string | null;
  /** 邮箱验证过没有。个人设置页据此显示状态与「重新发送」按钮。 */
  emailVerified: boolean;
  emailNotify: boolean;
  /** 已提交但还没点邮件确认的新邮箱。null = 没有正在进行的改邮箱流程。 */
  pendingEmail: string | null;
  /** 有没有设过密码。第三方登录建出来的账号没有，设置页据此决定要不要显示改密码。 */
  hasPassword: boolean;
  capabilities: string[];
}

/** 只是给前端决定按钮显隐的清单，真正的权限判定在服务端每个写接口里重做 */
export function capabilitiesOf(
  user: { status: string },
  permissions: readonly string[] = [],
): string[] {
  const caps: string[] = ["read"];

  // 认不出的键一律丢掉：组里可能残留改名前的旧项，透给前端只会让人困惑。
  for (const key of permissions) {
    if (key === "read") continue;
    if (!GROUP_PERMISSION_KEYS.has(key)) continue;
    if (!caps.includes(key)) caps.push(key);
  }

  // 有任意一项后台权限就自动获得 admin_access，admin_access 也可单独授予
  if (permissions.some((key) => ADMIN_PRIVILEGE_KEYS.has(key)) && !caps.includes("admin_access")) {
    caps.push("admin_access");
  }

  /** 被禁言的人仍可读、可改资料，只是不能写内容，掐的是权限而不是角色 */
  if (user.status !== "active") {
    return caps.filter((key) => key !== "write" && key !== "create_thread");
  }

  return caps;
}

function toPublicUser(
  row: UserCredentialRow,
  grants: readonly string[] = [],
  pendingEmail: string | null = null,
): PublicUser {
  return {
    id: row.id,
    handle: row.handle,
    displayName: row.displayName,
    email: row.email,
    role: row.role,
    status: row.status,
    trustLevel: row.trustLevel,
    bio: row.bio,
    avatarUrl: row.avatarUrl,
    emailVerified: row.emailVerifiedAt !== null,
    emailNotify: row.emailNotify,
    pendingEmail,
    hasPassword: row.passwordHash !== null,
    capabilities: capabilitiesOf(row, grants),
  };
}

/** 只认没用过且没过期的那一条，过期记录不能当成待确认地址 */
async function pendingEmailOf(userId: string): Promise<string | null> {
  const rows = await db
    .select({ newEmail: emailChanges.newEmail })
    .from(emailChanges)
    .where(
      and(
        eq(emailChanges.userId, userId),
        isNull(emailChanges.usedAt),
        gt(emailChanges.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(emailChanges.createdAt))
    .limit(1);

  return rows[0]?.newEmail ?? null;
}

/** 授权每次单独查且不缓存，撤权必须立刻生效 */
async function publicUserOf(row: UserCredentialRow): Promise<PublicUser> {
  const [grants, pendingEmail] = await Promise.all([
    listGrants(row.id),
    pendingEmailOf(row.id),
  ]);
  const user = toPublicUser(row, grants, pendingEmail);

  /** 要求验证邮箱时未验证账号只能读，只掐 write 与 create_thread，不动 moderate 与 admin:* */
  const settings = await getSettings();
  if (!settings.emailVerificationRequired || row.emailVerifiedAt) return user;

  return {
    ...user,
    capabilities: user.capabilities.filter(
      (capability) => capability !== "write" && capability !== "create_thread",
    ),
  };
}

export interface AuthResult {
  user: PublicUser;
  session: { id: string; expiresAt: Date };
}

export async function register(
  input: RegisterInput,
  meta: { userAgent?: string; ipAddress?: string },
): Promise<AuthResult> {
  // 注册开关在填表前判，关闭与仅邀请分别回不同的话
  const settings = await getSettings();
  if (settings.registrationMode === "closed") {
    throw forbidden("本站已关闭注册");
  }
  if (settings.registrationMode === "invitation" && !input.inviteCode) {
    throw validationFailed("本站目前仅限邀请注册", [
      { field: "inviteCode", message: "请填写邀请码" },
    ]);
  }

  // 两次存在性检查都在插入前做，否则只能拿到无意义的 23505
  if (await handleExists(input.handle)) {
    throw conflict("这个用户名已经被使用了");
  }
  if (await emailExists(input.email)) {
    throw conflict("这个邮箱已经注册过了");
  }

  // 邀请码先核销再建号：核销是带条件的 update，并发提交只有一人能过
  const consumed =
    settings.registrationMode === "invitation"
      ? await consumeInvitationCode(input.inviteCode ?? "")
      : null;

  let createdUserId: string | null = null;

  try {
    const passwordHash = await hashPassword(input.password);

    const created = await insertUser({
      handle: input.handle,
      displayName: input.displayName,
      email: input.email,
      passwordHash,
    });
    createdUserId = created.id;

    if (consumed) {
      await recordInvitationUse(consumed.codeId, created.id);
    }

    /** 没开「要求验证邮箱」就直接标记为已验证，发信失败不影响注册 */
    if (settings.emailVerificationRequired) {
      await sendVerificationMail(created.id, input.email, created.handle);
    } else {
      await markEmailVerified(created.id);
    }

    // 注册即登录。新账号信任等级 0，能回复不能发主题。
    const session = await createSession(created.id, meta);

    const row = await findUserById(created.id);
    if (!row) throw new Error("账号刚建好却读不回来");

    return { user: await publicUserOf(row), session };
  } catch (error) {
    // 邀请名额只在账号没建成时退回，已落库账号退名额等于白送一张码
    if (consumed && createdUserId === null) {
      await releaseInvitationUse(consumed.codeId);
    }
    throw error;
  }
}

/** 这里不建会话，防会话固定要求由路由在建新会话时作废旧会话 */
export async function login(input: LoginInput): Promise<{ user: PublicUser }> {
  const row = await findUserByIdentifier(input.identifier);

  // 账号不存在也要跑一次等成本的哈希校验，否则响应快慢就是侧信道
  if (!row) {
    await verifyPassword(DUMMY_HASH, input.password);
    throw unauthorized("用户名或密码不正确");
  }

  /** 无密码账号也用假哈希跑一次并抛同一句话，免得看出它是第三方建的 */
  const ok = await verifyPassword(row.passwordHash ?? DUMMY_HASH, input.password);
  if (!ok || !row.passwordHash) {
    throw unauthorized("用户名或密码不正确");
  }

  if (row.status === "deleted") {
    throw forbidden("这个账号已注销");
  }

  // 禁言的人可以登录、可以读帖，只是写不了。登录接口不负责拦这件事。
  return { user: await publicUserOf(row) };
}

/** 语法合法但永远匹配不上的 argon2id 哈希，用来让「不存在」与「密码错」耗时一致 */
const DUMMY_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$c29tZS1zdGF0aWMtc2FsdA$3vJ1o1nJ0hKQ0Y9l0zZ0kZ0hK0n0Q0Y0l0z0Z0kZ0hK";

export async function me(userId: string): Promise<PublicUser> {
  const row = await findUserById(userId);
  if (!row) throw unauthorized("请先登录");
  return publicUserOf(row);
}

export async function patchProfile(userId: string, input: UpdateProfileInput): Promise<PublicUser> {
  /** 改用户名默认关闭，需 handleChangeEnabled 打开，否则历史 @ 与链接全会变成红链 */
  if (input.handle !== undefined) {
    const settings = await getSettings();
    if (!settings.handleChangeEnabled) throw forbidden("本站不允许修改用户名");

    const current = await findUserById(userId);
    if (!current) throw unauthorized("请先登录");

    // 只改大小写不算改名也要放行，唯一索引建在 lower(handle) 上不会撞
    if (input.handle.toLowerCase() !== current.handle.toLowerCase()) {
      if (await handleExists(input.handle)) throw conflict("这个用户名已经被使用了");
    }
  }

  /** 走到这里的一定是外链，只放行 http(s) 绝对地址，站内路径一律不收 */
  let avatarUrl: string | null | undefined;
  if (input.avatarUrl !== undefined) {
    if (input.avatarUrl === null || input.avatarUrl.length === 0) {
      avatarUrl = null;
    } else {
      const settings = await getSettings();
      if (!settings.avatarAllowExternal) throw forbidden("本站不允许使用外链头像");

      let parsed: URL;
      try {
        parsed = new URL(input.avatarUrl);
      } catch {
        throw validationFailed("头像地址不是有效的链接", [
          { field: "avatarUrl", message: "地址格式不正确" },
        ]);
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw validationFailed("头像地址必须是 http(s) 链接", [
          { field: "avatarUrl", message: "只支持 http(s) 链接" },
        ]);
      }
      avatarUrl = parsed.toString();
    }
  }

  await updateProfile(userId, {
    ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
    ...(input.bio !== undefined ? { bio: input.bio } : {}),
    ...(input.handle !== undefined ? { handle: input.handle } : {}),
    ...(avatarUrl !== undefined ? { avatarUrl } : {}),
    ...(input.emailNotify !== undefined ? { emailNotify: input.emailNotify } : {}),
  });

  return me(userId);
}

export async function changePassword(
  userId: string,
  currentSessionId: string,
  input: ChangePasswordInput,
): Promise<{ revokedSessions: number }> {
  const row = await findUserById(userId);
  if (!row) throw unauthorized("请先登录");

  /** 无密码账号在这里一律按当前密码不正确处理，设密码走另一条不验旧密码的路径 */
  const ok = await verifyPassword(row.passwordHash ?? DUMMY_HASH, input.currentPassword);
  if (!ok || !row.passwordHash) {
    throw validationFailed("当前密码不正确", [
      { field: "currentPassword", message: "当前密码不正确" },
    ]);
  }

  if (input.currentPassword === input.newPassword) {
    throw validationFailed("新密码不能和当前密码相同", [
      { field: "newPassword", message: "新密码不能和当前密码相同" },
    ]);
  }

  await updatePasswordHash(userId, await hashPassword(input.newPassword));
  const revokedSessions = await deleteOtherSessions(userId, currentSessionId);

  return { revokedSessions };
}

/** 不做 User-Agent 解析，原始 UA 加 IP 已足够判断「是不是我」 */
export interface SessionItem {
  id: string;
  current: boolean;
  createdAt: string;
  expiresAt: string;
  userAgent: string | null;
  ipAddress: string | null;
}

export async function getSessions(userId: string, currentSessionId?: string): Promise<SessionItem[]> {
  const rows = await listSessions(userId);
  return rows.map((row) => ({
    id: row.id,
    current: row.id === currentSessionId,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    userAgent: row.userAgent,
    ipAddress: row.ipAddress,
  }));
}

export async function revokeSession(
  userId: string,
  sessionId: string,
  currentSessionId?: string,
): Promise<{ current: boolean }> {
  const removed = await revokeSessionRow(userId, sessionId);
  if (!removed) throw notFound("会话不存在");
  return { current: sessionId === currentSessionId };
}

export async function revokeOtherSessions(
  userId: string,
  currentSessionId: string,
): Promise<{ revokedSessions: number }> {
  return { revokedSessions: await deleteOtherSessions(userId, currentSessionId) };
}
/** 邮件链接优先用 site.url，请求头拼出的可能是反代内网地址 */
export function siteBase(siteUrl: string): string {
  return (siteUrl || env.WEB_ORIGIN).replace(/\/$/, "");
}

/** 发验证码。10 分钟有效，重发会让上一封邮件里的码失效。 */
async function sendVerificationMail(userId: string, email: string, handle: string): Promise<boolean> {
  const code = await issueEmailCode(userId, "email_verify");

  return sendMail({
    to: email,
    subject: "验证你的邮箱",
    text: [
      handle + "，你好：",
      "",
      "把下面的验证码填进设置页的邮箱卡片，完成邮箱验证，10 分钟内有效：",
      "",
      code,
      "",
      "如果不是你本人操作，忽略这封邮件即可。",
    ].join("\n"),
  });
}

/** 无论邮箱存不存在都返回同样结果，区分等于送一个账号枚举接口 */
export async function requestPasswordReset(email: string): Promise<void> {
  const settings = await getSettings();
  if (!settings.passwordResetEnabled) throw forbidden("本站没有开启邮件找回密码");

  const row = await findUserByEmail(email);
  // 已注销与没绑邮箱的账号都不发信，前者登不进去、后者没有收信地址
  if (!row || row.status === "deleted" || !row.email) return;

  const token = await issueAuthToken(row.id, "password_reset", PASSWORD_RESET_TTL_MS);
  const link = siteBase(settings.siteUrl) + "/reset-password?token=" + encodeURIComponent(token);

  await sendMail({
    to: row.email,
    subject: "重设你的密码",
    text: [
      row.displayName + "，你好：",
      "",
      "点开下面的链接设置新密码，30 分钟内有效：",
      link,
      "",
      "设置成功后，所有已登录的设备都会被退出。",
      "如果你没有申请过重设密码，忽略这封邮件即可 —— 你的密码不会被改动。",
    ].join("\n"),
  });
}

/** 令牌用过即废；改完密码踢掉全部会话，因为账号可能已在别人手里 */
export async function resetPassword(
  token: string,
  password: string,
): Promise<{ revokedSessions: number }> {
  const settings = await getSettings();
  if (!settings.passwordResetEnabled) throw forbidden("本站没有开启邮件找回密码");

  const userId = await consumeAuthToken(token, "password_reset");
  if (!userId) {
    throw validationFailed("这个链接已经失效，请重新申请", [
      { field: "token", message: "链接已失效" },
    ]);
  }

  await updatePasswordHash(userId, await hashPassword(password));
  return { revokedSessions: await deleteSessionsOfUser(userId) };
}

/** 验证码核销后写 email_verified_at，同一个码第二次用会失败，这是期望行为 */
export async function verifyEmail(userId: string, code: string): Promise<{ verified: true }> {
  const ok = await consumeEmailCode(userId, code, "email_verify");
  if (!ok) {
    throw validationFailed("验证码不对或已经过期，请重新发送", [
      { field: "code", message: "验证码无效" },
    ]);
  }

  await markEmailVerified(userId);
  return { verified: true };
}

/** 重新发送验证邮件。只有「要求验证邮箱」且确实没验证过时才发。 */
export async function resendEmailVerification(userId: string): Promise<{ sent: true }> {
  const row = await findUserById(userId);
  if (!row) throw unauthorized("请先登录");
  if (row.emailVerifiedAt) {
    throw validationFailed("邮箱已经验证过了", [{ field: "email", message: "无需再验证" }]);
  }

  const settings = await getSettings();
  if (!settings.emailVerificationRequired) {
    throw validationFailed("本站没有开启邮箱验证");
  }
  if (!row.email) throw validationFailed("这个账号还没有绑定邮箱");

  const sent = await sendVerificationMail(row.id, row.email, row.handle);
  // 发不出去要当场说清：否则用户等一封永远不会到的邮件。
  if (!sent) throw conflict("验证邮件没能发出去，请检查发信设置");
  return { sent: true };
}

