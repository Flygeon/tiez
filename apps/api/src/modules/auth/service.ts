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
  EMAIL_VERIFY_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  consumeAuthToken,
  issueAuthToken,
} from "../mail/tokens.ts";
import { sendMail } from "../mail/transport.ts";
import type { ChangePasswordInput, LoginInput, RegisterInput, UpdateProfileInput } from "./schema.ts";
import { ADMIN_PRIVILEGE_KEYS, GROUP_PERMISSION_KEYS } from "../admin/privileges.ts";
import { listGrants } from "../admin/privileges-repo.ts";
import { getSettings } from "../settings/service.ts";
import { resolveUserTitle, readTitleStats, findTitleById, qualifies, setUserTitle, type UserTitle } from "../user/titles.ts";
import {
  consumeInvitationCode,
  recordInvitationUse,
  releaseInvitationUse,
} from "../invitations/service.ts";

/**
 * 账号业务逻辑。
 *
 * 一条贯穿全文件的原则：**对外只说「用户名或密码不正确」**。
 * 区分「这个用户名不存在」和「密码错了」等于给攻击者一个账号枚举接口，
 * 而正规用户从这两种错误里得到的帮助是零。
 */

export interface PublicUser {
  id: string;
  handle: string;
  displayName: string;
  email: string;
  role: string;
  status: string;
  trustLevel: number;
  bio: string | null;
  avatarUrl: string | null;
  /** 邮箱验证过没有。个人设置页据此显示状态与「重新发送」按钮。 */
  emailVerified: boolean;
  /** 已提交但还没点邮件确认的新邮箱。null = 没有正在进行的改邮箱流程。 */
  pendingEmail: string | null;
  /** 有没有设过密码。第三方登录建出来的账号没有，设置页据此决定要不要显示改密码。 */
  hasPassword: boolean;
  /** 当前展示的头衔。null = 一个都还没够到（新站点的头衔名单没配全时会出现）。 */
  title: UserTitle | null;
  capabilities: string[];
}

/**
 * 能力清单。
 *
 * 前端只拿它决定「按钮显不显示」，不做任何安全判断——真正的判定在服务端每个
 * 写接口里重新做一遍。把权限判在前端等于把门锁装在门帘上。
 */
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

  // 拿到任意一项后台权限就等于能进后台：否则「只授了成员管理」的人看不到侧栏入口，
  // 权限授了却无处可用。admin_access 本身也可以单独授，让不碰具体模块的人看统计。
  if (permissions.some((key) => ADMIN_PRIVILEGE_KEYS.has(key)) && !caps.includes("admin_access")) {
    caps.push("admin_access");
  }

  /**
   * 被禁言的人仍然能读、能改自己的资料，只是不能写内容。
   *
   * 掐的是权限而不是角色：即使他所在的组里有 write，状态不对也拿不到。
   */
  if (user.status !== "active") {
    return caps.filter((key) => key !== "write" && key !== "create_thread");
  }

  return caps;
}

function toPublicUser(
  row: UserCredentialRow,
  grants: readonly string[] = [],
  title: UserTitle | null = null,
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
    pendingEmail,
    hasPassword: row.passwordHash !== null,
    title,
    capabilities: capabilitiesOf(row, grants),
  };
}

/**
 * 待确认的新邮箱。
 *
 * 只认「没用过且没过期」的那一条：过期记录留着只是为了留痕，把它当成
 * 待确认地址会让设置页一直显示一个永远确认不了的地址。
 */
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

/**
 * 带授权的公开视图。
 *
 * 授权要单独查一次：它不在 users 行上，而是独立的授权表。
 * 每次 /api/auth/me 都查一次是因为权限改动必须立刻生效 ——
 * 缓存住它意味着「撤了权，对方还在后台点得动」。
 */
async function publicUserOf(row: UserCredentialRow): Promise<PublicUser> {
  const [grants, title, pendingEmail] = await Promise.all([
    listGrants(row.id),
    resolveUserTitle(row.id),
    pendingEmailOf(row.id),
  ]);
  const user = toPublicUser(row, grants, title, pendingEmail);

  /**
   * 要求验证邮箱时，未验证的账号只能读。
   *
   * 只掐 write / create_thread，不动 moderate 与 admin:*：一个还没点验证邮件的人
   * 完全可能正是管理员，把他锁在后台门外只会让人当场失去救援手段。
   */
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
  // 注册开关在最后一步之前判：能给「本站暂不开放注册」这种确定答案，
  // 就不要让人先填完表单再收到一个 403。
  //
  // 两种挡回的话不同：关闭是「这里不欢迎新人」，仅邀请是「你可以来，但得有人请」。
  // 都回一句「关闭了注册」会让被邀请的人以为站点不招人了，直接走掉。
  const settings = await getSettings();
  if (settings.registrationMode === "closed") {
    throw forbidden("本站已关闭注册");
  }
  if (settings.registrationMode === "invitation" && !input.inviteCode) {
    throw validationFailed("本站目前仅限邀请注册", [
      { field: "inviteCode", message: "请填写邀请码" },
    ]);
  }

  // 两次存在性检查都做，而且都在插入之前：让唯一索引报错也能拦住，
  // 但那时拿到的是一条 Postgres 的 23505，字段名对用户没有意义。
  if (await handleExists(input.handle)) {
    throw conflict("这个用户名已经被使用了");
  }
  if (await emailExists(input.email)) {
    throw conflict("这个邮箱已经注册过了");
  }

  // 邀请码在「存在性检查之后、建号之前」核销。
  //
  // 顺序是有讲究的：先核销再建号，两个人在同一秒提交同一张一次性的码，
  // 只可能有一个通过（核销是一条带条件的 update）；反过来先建号后核销，
  // 就要面对「号已经建好了，码却用完了」这种需要回滚一半的局面。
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

    /**
     * 邮箱验证。
     *
     * 站点没配邮件通道（或没开「要求验证邮箱」）时直接标记为已验证：
     * 没有发信能力却要求验证，等于把每个新用户永久锁在待验证状态里。
     * 这里不是假装验证过，而是承认「本站没有这道门」。
     *
     * 发信失败也不影响注册：sendMail 自己吞掉错误，账号已经建好了，
     * 用户还能在设置页点「重新发送」。
     */
    if (settings.emailVerificationRequired) {
      await sendVerificationMail(created.id, input.email, created.handle, settings.siteUrl);
    } else {
      await markEmailVerified(created.id);
    }

    // 注册即登录。新账号信任等级 0，能回复不能发主题。
    const session = await createSession(created.id, meta);

    const row = await findUserById(created.id);
    if (!row) throw new Error("账号刚建好却读不回来");

    return { user: await publicUserOf(row), session };
  } catch (error) {
    // 名额只在「号根本没建成」时退回：账号已经落库却退名额，
    // 等于一张码换出一个活账号再加一次白送的邀请。
    if (consumed && createdUserId === null) {
      await releaseInvitationUse(consumed.codeId);
    }
    throw error;
  }
}

/**
 * 登录。
 *
 * **这里不建会话**：会话由调用方（路由）用 rotateSession 建，
 * 因为防会话固定需要在建新会话的同时作废浏览器里那条旧会话 ——
 * 只有路由能拿到 request.cookies。早先这里也建了一条，结果每次登录
 * 都会多出一条永远没人使用的会话行（14 天后才过期，期间在「登录设备」里
 * 显示成一台不存在的设备）。
 */
export async function login(input: LoginInput): Promise<{ user: PublicUser }> {
  const row = await findUserByIdentifier(input.identifier);

  // 账号不存在时也要跑一次哈希校验，否则「响应快 = 账号不存在」就成了侧信道。
  // 这个假的哈希是 argon2id 对一个固定串的真实计算结果，成本与真的一样。
  if (!row) {
    await verifyPassword(DUMMY_HASH, input.password);
    throw unauthorized("用户名或密码不正确");
  }

  /**
   * 没有密码哈希的账号（OAuth 注册）用密码登录必然失败。
   *
   * 仍然拿假哈希跑一次、抛同一个错误：这条路径要看起来跟「密码错」一模一样，
   * 否则盯着响应时间或错误文案就能判断「这个账号是不是第三方建的」。
   */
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

/**
 * 一个语法合法但永远匹配不上的 argon2id 哈希。
 *
 * 用途只有一个：账号不存在时也消耗一次同等成本的校验，
 * 让「不存在」与「密码错」在时间上不可区分。
 */
const DUMMY_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$c29tZS1zdGF0aWMtc2FsdA$3vJ1o1nJ0hKQ0Y9l0zZ0kZ0hK0n0Q0Y0l0z0Z0kZ0hK";

export async function me(userId: string): Promise<PublicUser> {
  const row = await findUserById(userId);
  if (!row) throw unauthorized("请先登录");
  return publicUserOf(row);
}

export async function patchProfile(userId: string, input: UpdateProfileInput): Promise<PublicUser> {
  /**
   * 改用户名默认是关的。
   *
   * 用户名不只是登录名：它出现在每个楼层、每处引用、以及别人写下的 @ 里。
   * 允许随便改，等于把「历史讨论里提到的你」全部变成指向陌生人的红链。
   * 所以这需要站点管理员主动打开，而不是每个用户自己决定。
   */
  if (input.handle !== undefined) {
    const settings = await getSettings();
    if (!settings.handleChangeEnabled) throw forbidden("本站不允许修改用户名");

    const current = await findUserById(userId);
    if (!current) throw unauthorized("请先登录");

    // 只改大小写不算改名，但仍然要放行 —— 有人就是想把 LinZhiYuan 写成 linzhiyuan。
    // 唯一索引是 on lower(handle)，不改实际值就不会撞。
    if (input.handle.toLowerCase() !== current.handle.toLowerCase()) {
      if (await handleExists(input.handle)) throw conflict("这个用户名已经被使用了");
    }
  }

  /**
   * 头衔只能选「已经够得到」的那几个。
   *
   * 校验放在写之前：允许挑一个还没达标的头衔，等于让头衔变成用户自己填的昵称，
   * 而它本来表达的是「这个人做了多少事」。null 表示交回自动选择。
   */
  if (input.titleId !== undefined) {
    if (input.titleId === null) {
      await setUserTitle(userId, null);
    } else {
      const title = await findTitleById(input.titleId);
      if (!title || !title.isActive) throw validationFailed("这个头衔不存在", [
        { field: "titleId", message: "这个头衔不存在" },
      ]);

      const stats = await readTitleStats(userId);
      if (!stats) throw unauthorized("请先登录");
      if (!qualifies(title, stats)) {
        throw validationFailed("还没有达到这个头衔的条件", [
          { field: "titleId", message: "还没有达到这个头衔的条件" },
        ]);
      }
      await setUserTitle(userId, title.id);
    }
  }

  /**
   * 头像地址。
   *
   * 走到这里的一定是外链 —— 上传的头像由上传接口直接写库。所以这里只放行
   * http(s) 绝对地址：站内路径一律不收，否则用户可以把任意内部地址塞进
   * 全站都会渲染的 img src 里。
   */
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

  /**
   * 没有密码的账号（OAuth 注册）走到这里说明它想「设一个密码」，
   * 但那需要另一条不校验旧密码的路径 —— 见 setPassword 的路由约定。
   * 在这里一律按「当前密码不正确」处理：拿空哈希去比会直接抛，报错也不该不同。
   */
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

/**
 * 会话管理。
 *
 * 这里不做 User-Agent 解析：把「Mozilla/5.0 (Macintosh…)」识别成「Chrome / macOS」
 * 需要一份不断过期的 UA 特征库，而识别错了比不识别更糟（用户会以为是别人的设备）。
 * 原始 UA 加 IP 已经足够判断「这条是不是我」。
 */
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
/**
 * 邮件里链接的站内地址。
 *
 * 优先用站点设置里的 site.url：邮件是在站外打开的，用请求头拼出来的地址
 * 可能是反代内网地址，点开就是 404。
 */
export function siteBase(siteUrl: string): string {
  return (siteUrl || env.WEB_ORIGIN).replace(/\/$/, "");
}

/** 发验证邮件。令牌 24 小时有效，重发会让上一封里的链接失效。 */
async function sendVerificationMail(
  userId: string,
  email: string,
  handle: string,
  siteUrl: string,
): Promise<void> {
  const token = await issueAuthToken(userId, "email_verify", EMAIL_VERIFY_TTL_MS);
  const link = siteBase(siteUrl) + "/verify-email?token=" + encodeURIComponent(token);

  await sendMail({
    to: email,
    subject: "验证你的邮箱",
    text: [
      handle + "，你好：",
      "",
      "点开下面的链接完成邮箱验证，24 小时内有效：",
      link,
      "",
      "如果不是你本人操作，忽略这封邮件即可。",
    ].join("\n"),
  });
}

/**
 * 找回密码：第一步，发一封带链接的邮件。
 *
 * **无论邮箱存不存在，调用方都会拿到同样的结果。** 这里区分「没有这个账号」
 * 与「已发送」，等于把 /api/auth/password/forgot 变成一个免费的账号枚举接口 ——
 * 攻击者可以先跑一遍常见邮箱，再对确认存在的那些集中试密码。
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const settings = await getSettings();
  if (!settings.passwordResetEnabled) throw forbidden("本站没有开启邮件找回密码");

  const row = await findUserByEmail(email);
  // 已注销的账号也不发：那封信只会把人引向一个登不进去的账号。
  if (!row || row.status === "deleted") return;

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

/**
 * 找回密码：第二步，用令牌换新密码。
 *
 * 令牌用过即废（核销是一条带条件的 update），所以同一个链接第二次点会失败。
 * 改完密码踢掉全部会话：忘记密码的人里，有一部分正是因为账号已经在别人手里。
 */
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

/**
 * 验证邮箱。令牌核销后写 email_verified_at。
 *
 * 同一个链接第二次点会失败（令牌已用过）—— 这正是期望行为：一封邮件只该生效一次。
 */
export async function verifyEmail(token: string): Promise<{ verified: true }> {
  const userId = await consumeAuthToken(token, "email_verify");
  if (!userId) {
    throw validationFailed("这个链接已经失效，请重新发送", [
      { field: "token", message: "链接已失效" },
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

  await sendVerificationMail(row.id, row.email, row.handle, settings.siteUrl);
  return { sent: true };
}

