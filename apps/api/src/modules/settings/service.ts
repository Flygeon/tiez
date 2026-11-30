import sanitizeHtml from "sanitize-html";
import { validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { writeAudit } from "../moderation/repo.ts";
import {
  CATEGORY_LABELS,
  SETTING_BY_KEY,
  SETTING_DEFINITIONS,
  coerceSettingValue,
  defaultSettings,
  toResolved,
  type ResolvedSettings,
  type SettingValue,
} from "./catalog.ts";
import { env } from "../../env.ts";
import { configureMail } from "../mail/transport.ts";
import {
  configuredOAuthProviders,
  oauthCallbackUrlOf,
  type OAuthProviderSummary,
} from "../oauth/providers.ts";
import { deleteSettings, loadSettings, upsertSettings } from "./repo.ts";
import { decryptSecret, encryptSecret, secretStateOf, type SecretState } from "./secrets.ts";

/** 站点设置服务：30 秒 TTL 容忍多副本延迟，inflight 去重防冷启动缓存击穿。 */

const CACHE_TTL_MS = 30_000;

/** stored 记录库里确实有这一行的键：env 回退只对从没配过的项生效。 */
let cache: { raw: Record<string, SettingValue>; stored: Set<string>; expiresAt: number } | null = null;

/** 最近一次算出来的、业务代码可直接用的一份。限速钩子这类同步路径要用它。 */
let snapshot: ResolvedSettings | null = null;

/** 正在进行的加载。并发请求共用它，避免同一时刻打一堆重复查询。 */
let inflight: Promise<void> | null = null;

/** 写完设置必须立刻调用：否则此刻的读还会命中旧缓存。 */
export function invalidateSettingsCache(): void {
  cache = null;
}

/** 库值叠加在默认值上，旧布尔 registration.enabled 仍按三态 mode 读取。 */
async function loadMerged(): Promise<{
  merged: Record<string, SettingValue>;
  stored: Set<string>;
}> {
  const merged = defaultSettings();
  const stored = new Set<string>();
  let legacyRegistration: boolean | undefined;

  for (const row of await loadSettings()) {
    if (row.key === "registration.enabled") {
      legacyRegistration = row.value === true;
      continue;
    }
    if (SETTING_BY_KEY.has(row.key)) {
      merged[row.key] = row.value;
      stored.add(row.key);
    }
  }

  if (legacyRegistration !== undefined && merged["registration.mode"] === "open") {
    merged["registration.mode"] = legacyRegistration ? "open" : "closed";
  }

  return { merged, stored };
}

async function getRawSettings(): Promise<{
  raw: Record<string, SettingValue>;
  stored: Set<string>;
}> {
  const now = Date.now();
  if (cache && cache.expiresAt > now) return cache;

  if (inflight) {
    await inflight;
    if (cache && cache.expiresAt > Date.now()) return cache;
  }

  const running = (async () => {
    const loaded = await loadMerged();
    cache = { raw: loaded.merged, stored: loaded.stored, expiresAt: Date.now() + CACHE_TTL_MS };
  })();

  inflight = running.finally(() => {
    inflight = null;
  });

  await inflight;
  return cache!;
}

/** 解密库里的密文并算出每项状态：values 只在进程内流转，接口只给 secrets 状态。 */
function materialize(raw: Record<string, SettingValue>): {
  values: Record<string, SettingValue>;
  secrets: Record<string, SecretState>;
} {
  const values: Record<string, SettingValue> = { ...raw };
  const secrets: Record<string, SecretState> = {};

  for (const definition of SETTING_DEFINITIONS) {
    if (definition.type !== "secret") continue;
    const state = secretStateOf(values[definition.key]);
    secrets[definition.key] = state;
    values[definition.key] = state === "set" ? (decryptSecret(String(values[definition.key])) ?? "") : "";
  }

  return { values, secrets };
}

/** 回退顺序「库里的值 → 环境变量 → 代码默认值」，库里填了值就以库为准。 */
function withEnvFallbacks(resolved: ResolvedSettings, stored: Set<string>): ResolvedSettings {
  /** 库里有这一行就认定管理员表过态、env 不得插话；参数顺序：key、env 值、当前值。 */
  const pick = (key: string, envValue: string, current: string): string =>
    stored.has(key) ? current : envValue || current;

  return {
    ...resolved,
    /** 通道没在库里表过态时按环境变量推断：只有 RESEND_API_KEY 的部署默认走 Resend。 */
    mailProvider: stored.has("mail.provider")
      ? resolved.mailProvider
      : env.RESEND_API_KEY && !env.MAIL_URL
        ? "resend"
        : "smtp",
    mailSmtpUrl: pick("mail.smtpUrl", env.MAIL_URL ?? "", resolved.mailSmtpUrl),
    mailResendApiKey: pick(
      "mail.resendApiKey",
      env.RESEND_API_KEY ?? "",
      resolved.mailResendApiKey,
    ),
    mailFrom: pick("mail.from", env.MAIL_FROM, resolved.mailFrom),
    mailLog: stored.has("mail.log")
      ? resolved.mailLog
      : resolved.mailLog || (env.NODE_ENV !== "production" && env.MAIL_LOG),
    oauthGithubClientId: pick("login.github.clientId", env.OAUTH_GITHUB_CLIENT_ID ?? "", resolved.oauthGithubClientId),
    oauthGithubClientSecret: pick("login.github.clientSecret", env.OAUTH_GITHUB_CLIENT_SECRET ?? "", resolved.oauthGithubClientSecret),
    oauthOidcIssuer: pick("login.oidc.issuer", env.OAUTH_OIDC_ISSUER ?? "", resolved.oauthOidcIssuer),
    oauthOidcClientId: pick("login.oidc.clientId", env.OAUTH_OIDC_CLIENT_ID ?? "", resolved.oauthOidcClientId),
    oauthOidcClientSecret: pick("login.oidc.clientSecret", env.OAUTH_OIDC_CLIENT_SECRET ?? "", resolved.oauthOidcClientSecret),
    oauthOidcName: pick("login.oidc.name", env.OAUTH_OIDC_NAME, resolved.oauthOidcName),
    webauthnRpId: pick("login.webauthn.rpId", env.WEBAUTHN_RP_ID, resolved.webauthnRpId),
    webauthnRpName: pick("login.webauthn.rpName", env.WEBAUTHN_RP_NAME, resolved.webauthnRpName),
    webauthnOrigin: pick("login.webauthn.origin", env.WEBAUTHN_ORIGIN, resolved.webauthnOrigin),
  };
}

/** 没有 SMTP 时找回密码与邮箱验证一律不生效，并把生效的 SMTP 配置推给发信模块。 */
function applyMailGate(resolved: ResolvedSettings): ResolvedSettings {
  const available = configureMail({
    provider: resolved.mailProvider,
    smtpUrl: resolved.mailSmtpUrl,
    resendApiKey: resolved.mailResendApiKey,
    from: resolved.mailFrom,
    logToConsole: resolved.mailLog,
  });
  return {
    ...resolved,
    passwordResetEnabled: resolved.passwordResetEnabled && available,
    emailVerificationRequired: resolved.emailVerificationRequired && available,
  };
}

/** 从一份「库里的原始值」算出业务代码要用的那一份。 */
function resolveAll(
  raw: Record<string, SettingValue>,
  stored: Set<string>,
): ResolvedSettings {
  const { values } = materialize(raw);
  return applyMailGate(withEnvFallbacks(toResolved(values), stored));
}

/** 业务代码唯一该用的入口（异步）。 */
export async function getSettings(): Promise<ResolvedSettings> {
  const { raw, stored } = await getRawSettings();
  const resolved = resolveAll(raw, stored);
  snapshot = resolved;
  return resolved;
}

/** 同步拿最近一次设置并触发后台刷新；首次调用返回全默认值，不在钩子里 await 数据库。 */
export function getSettingsSnapshot(): ResolvedSettings {
  if (cache && cache.expiresAt > Date.now()) {
    if (!snapshot) snapshot = resolveAll(cache.raw, cache.stored);
    return snapshot;
  }

  void getSettings().catch((error: unknown) => {
    console.error("读取站点设置失败，暂时按默认值处理：", error);
  });

  return snapshot ?? resolveAll(defaultSettings(), new Set());
}

/** 后台设置载荷：secret 键一律为空串，真实状态放在 secrets 里。 */
export interface SettingsPayload {
  settings: Record<string, SettingValue>;
  catalog: typeof SETTING_DEFINITIONS;
  categories: Array<{ key: string; label: string }>;
  secrets: Record<string, SecretState>;
  /** 上一次保存后需要重启的键（结构上让页面能提示，不持久化）。 */
  restartRequired: string[];
  /** 第三方登录的回调地址，配 OAuth 应用时要原样填进去。 */
  oauthCallbackUrls: Record<string, string>;
}

/** jsonb 读回来已解一层，navmenu 这类设置要还原成 JSON 文本再交给表单。 */
function normalizeForForm(raw: Record<string, SettingValue>): Record<string, SettingValue> {
  const out: Record<string, SettingValue> = { ...raw };
  for (const definition of SETTING_DEFINITIONS) {
    if (definition.format !== "navmenu") continue;
    const value = out[definition.key];
    if (value === undefined || typeof value === "string") continue;
    try {
      out[definition.key] = JSON.stringify(value);
    } catch {
      out[definition.key] = definition.default;
    }
  }
  return out;
}

export async function getSettingsPayload(): Promise<SettingsPayload> {
  const { raw, stored } = await getRawSettings();
  const { values, secrets } = materialize(raw);
  const settings = normalizeForForm(values);
  // 回调地址清单要用「生效后」的配置：靠 env 配的部署也得看到这两个地址。
  const resolved = resolveAll(raw, stored);

  for (const key of Object.keys(secrets)) settings[key] = "";

  return {
    settings,
    catalog: SETTING_DEFINITIONS,
    categories: Object.entries(CATEGORY_LABELS).map(([key, label]) => ({ key, label })),
    secrets,
    restartRequired: [],
    oauthCallbackUrls: Object.fromEntries(
      configuredOAuthProviders(resolved).map((provider) => [
        provider.id,
        oauthCallbackUrlOf(provider.id),
      ]),
    ),
  };
}

/** 改设置先全部逐项校验、再跨字段校验、最后才写库，避免写进去一半。 */
export async function updateSettings(
  actor: SessionUser,
  values: Record<string, unknown>,
  ip: string | null,
): Promise<SettingsPayload> {
  const entries = Object.entries(values ?? {});
  if (entries.length === 0) throw validationFailed("没有要修改的设置项");

  const coerced: Array<{ key: string; value: SettingValue }> = [];
  /** 要删掉的行：secret 被显式清空时回到「未配置」，而不是存一个空串。 */
  const cleared: string[] = [];
  /** 本次改动里需要重启才生效的键。 */
  const restart = new Set<string>();
  /** 本次提交涉及的 secret 键，审计时按「已设置/已清除」脱敏。 */
  const secretKeys = new Set<string>();

  for (const [key, raw] of entries) {
    const definition = SETTING_BY_KEY.get(key);
    if (!definition) {
      throw validationFailed("未知的设置项：" + key, [
        { field: key, message: "设置项不存在" },
      ]);
    }

    if (definition.type === "secret") {
      secretKeys.add(key);
      if (definition.requiresRestart) restart.add(key);
      // 三态：不传不动；空串清除；留空不等于清除，否则保存别的项会抹掉密钥。
      if (raw === null || raw === undefined) continue;
      if (typeof raw !== "string") {
        throw validationFailed(definition.label + "必须是文本", [
          { field: key, message: "必须是文本" },
        ]);
      }
      const plain = coerceSettingValue(definition, raw) as string;
      if (plain.length === 0) {
        cleared.push(key);
        continue;
      }
      coerced.push({ key, value: encryptSecret(plain) });
      continue;
    }

    coerced.push({ key, value: coerceSettingValue(definition, raw) });
    if (definition.requiresRestart) restart.add(key);
  }

  if (coerced.length === 0 && cleared.length === 0) {
    throw validationFailed("没有要修改的设置项");
  }

  // 跨字段校验必须用「改完之后」的值：只改最少字数时，最多字数要取库里的现值。
  const { raw: before } = await getRawSettings();
  const after: Record<string, SettingValue> = { ...before };
  for (const entry of coerced) after[entry.key] = entry.value;

  const resolved = toResolved(after);
  if (resolved.minPostLength > resolved.maxPostLength) {
    throw validationFailed("正文最少字数不能大于最多字数", [
      { field: "content.minPostLength", message: "不能大于正文最多字数" },
    ]);
  }

  if (coerced.length > 0) await upsertSettings(coerced, actor.id);
  if (cleared.length > 0) await deleteSettings(cleared);
  invalidateSettingsCache();

  /** 审计里只写「已设置 / 已清除」，不写密钥本身。 */
  const auditValue = (key: string, value: SettingValue | undefined): SettingValue => {
    if (!secretKeys.has(key)) return value ?? "";
    return value ? "已设置" : "已清除";
  };

  await writeAudit({
    actorId: actor.id,
    action: "settings.update",
    targetType: "settings",
    // 审计表 target_id 必须是非空 uuid，设置项的键不是，改用站点占位 id 并把键记进 after。
    targetId: "00000000-0000-0000-0000-000000000000",
    before: Object.fromEntries(
      [...coerced, ...cleared.map((key) => ({ key, value: "" }))].map((entry) => [
        entry.key,
        auditValue(entry.key, before[entry.key]),
      ]),
    ),
    after: Object.fromEntries(
      [...coerced, ...cleared.map((key) => ({ key, value: "" }))].map((entry) => [
        entry.key,
        auditValue(entry.key, entry.value),
      ]),
    ),
    ip,
  });

  return {
    ...(await getSettingsPayload()),
    restartRequired: [...restart],
  };
}

/** 导出的配置里 secrets 只有状态、没有明文密文，迁移时密钥需在导入后单独重填。 */
export interface SettingsExport {
  format: "tiez-settings";
  version: 1;
  exportedAt: string;
  settings: Record<string, SettingValue>;
  secrets: Record<string, SecretState>;
}

export async function exportSettings(): Promise<SettingsExport> {
  const payload = await getSettingsPayload();
  return {
    format: "tiez-settings",
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: payload.settings,
    secrets: payload.secrets,
  };
}

export interface SettingsImportResult extends SettingsPayload {
  /** 真正写进去的键。 */
  imported: string[];
  /** 被跳过的敏感项：它们需要重新填，不会从文件里恢复。 */
  skippedSecrets: string[];
}

/** 只认本站导出的那一份结构。字段名写死在这里，不做「尽力而为」的兼容。 */
function parseSettingsExport(payload: unknown): Record<string, SettingValue> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw validationFailed("导入的文件不是有效的配置对象");
  }
  const record = payload as Record<string, unknown>;
  if (record.format !== "tiez-settings") {
    throw validationFailed("这不是本站导出的配置文件", [
      { field: "format", message: "应为 tiez-settings" },
    ]);
  }
  if (record.version !== 1) {
    throw validationFailed("配置文件版本不支持，当前只认 version 1", [
      { field: "version", message: "只支持 1" },
    ]);
  }
  const settings = record.settings;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw validationFailed("配置文件里没有 settings 段落", [
      { field: "settings", message: "缺少该段落" },
    ]);
  }
  return settings as Record<string, SettingValue>;
}

/** 导入配置复用 updateSettings 的整套校验，避免两条路径的规则分叉。 */
export async function importSettings(
  actor: SessionUser,
  payload: unknown,
  ip: string | null,
): Promise<SettingsImportResult> {
  const incoming = parseSettingsExport(payload);

  const writable: Record<string, SettingValue> = {};
  const skippedSecrets: string[] = [];
  for (const [key, value] of Object.entries(incoming)) {
    const definition = SETTING_BY_KEY.get(key);
    if (!definition) {
      throw validationFailed("未知的设置项：" + key, [
        { field: key, message: "设置项不存在" },
      ]);
    }
    if (definition.type === "secret") skippedSecrets.push(key);
    else writable[key] = value;
  }

  if (Object.keys(writable).length === 0) {
    throw validationFailed("配置文件里没有可导入的设置项");
  }

  const result = await updateSettings(actor, writable, ip);
  return {
    ...result,
    imported: Object.keys(writable),
    skippedSecrets,
  };
}

/** 页脚允许的标签。只有链接和最基本的排版，没有 style/script/img/iframe。 */
const FOOTER_ALLOWED_TAGS = ["a", "br", "strong", "em", "p", "span"];

/** 页脚 HTML 清洗，链接强制补 rel="nofollow ugc noopener"。 */
export function sanitizeFooterHtml(html: string): string {
  if (!html) return "";
  return sanitizeHtml(html, {
    allowedTags: FOOTER_ALLOWED_TAGS,
    allowedAttributes: { a: ["href", "rel", "target"] },
    allowedSchemes: ["http", "https", "mailto"],
    // 白名单外的标签连同文字整段丢弃，不把没见过标记的内容拼进页面。
    disallowedTagsMode: "discard",
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, rel: "nofollow ugc noopener" },
      }),
    },
  }).trim();
}

export interface PublicConfig {
  siteTitle: string;
  siteDescription: string;
  siteUrl: string;
  siteKeywords: string;
  /** 顶栏导航菜单的 JSON 字符串，未登录也能读，由前端解析后渲染。 */
  navMenu: string;
  logoUrl: string;
  faviconUrl: string;
  footerHtml: string;
  /** 页脚分栏与社交图标的 JSON 字符串，未登录也能读。 */
  footerColumns: string;
  footerSocial: string;
  /** 页脚显示范围：所有页面 / 只在首页 / 关闭。 */
  footerScope: ResolvedSettings["footerScope"];
  /** 版权署名；留空时前端用 siteTitle。 */
  footerCopyright: string;
  /** 首页要不要显示右侧栏。false 时主列表铺满整宽。 */
  railVisible: boolean;
  registrationMode: ResolvedSettings["registrationMode"];
  /** 兼容旧前端：registrationMode === "open" 的布尔投影。 */
  registrationEnabled: boolean;
  /** 普通用户能否自己改用户名。个人设置页据此决定要不要显示用户名输入框。 */
  handleChangeEnabled: boolean;
  /** 头像能不能填外链地址。关闭时个人设置页只提供上传。 */
  avatarAllowExternal: boolean;
  /** 头像上传的大小上限（KB），前端据此提前拦一次。 */
  avatarMaxSizeKb: number;
  /** 允许的头像格式枚举值，前端据此生成文件选择框的 accept。 */
  avatarFormats: string;
  /** 积分系统总开关。关闭时钱包、签到、打赏入口整个不出现。 */
  currencyEnabled: boolean;
  /** 默认货币代号，前端展示余额时用它取名字与符号。 */
  currencyDefaultCode: string;
  /** 签到是否开放，以及一次签到的基础奖励（前端据此提前说明能拿多少）。 */
  checkInEnabled: boolean;
  checkInBase: number;
  checkInStreakBonus: number;
  /** 打赏开关与金额区间。前端据此决定入口与输入框的上限。 */
  rewardEnabled: boolean;
  rewardMin: number;
  rewardMax: number;
  /** 找回密码入口要不要出现。没配 SMTP 时恒为 false。 */
  passwordResetEnabled: boolean;
  /** 未验证邮箱的账号能不能写。没配 SMTP 时恒为 false。 */
  emailVerificationRequired: boolean;
  /** 已配置的第三方登录提供方，只给 id 与显示名，空数组则不出现按钮。 */
  oauthProviders: OAuthProviderSummary[];
}

/** 公开配置只放页面渲染项，能否公开由 catalog 的 public 标记决定，不另写名单。 */
export async function getPublicConfig(): Promise<PublicConfig> {
  const settings = await getSettings();
  return {
    siteTitle: settings.siteTitle,
    siteDescription: settings.siteDescription,
    siteUrl: settings.siteUrl,
    siteKeywords: settings.siteKeywords,
    navMenu: settings.navMenu,
    logoUrl: settings.logoUrl,
    faviconUrl: settings.faviconUrl,
    // 清洗放在出口：库里存原始内容，放宽/收紧白名单时不必回填历史数据。
    footerHtml: sanitizeFooterHtml(settings.footerHtml),
    footerColumns: settings.footerColumns,
    footerSocial: settings.footerSocial,
    footerScope: settings.footerScope,
    footerCopyright: settings.footerCopyright,
    railVisible: settings.railVisible,
    registrationMode: settings.registrationMode,
    registrationEnabled: settings.registrationEnabled,
    handleChangeEnabled: settings.handleChangeEnabled,
    avatarAllowExternal: settings.avatarAllowExternal,
    avatarMaxSizeKb: settings.avatarMaxSizeKb,
    avatarFormats: settings.avatarFormats,
    currencyEnabled: settings.currencyEnabled,
    currencyDefaultCode: settings.currencyDefaultCode,
    checkInEnabled: settings.checkInEnabled,
    checkInBase: settings.checkInBase,
    checkInStreakBonus: settings.checkInStreakBonus,
    rewardEnabled: settings.rewardEnabled,
    rewardMin: settings.rewardMin,
    rewardMax: settings.rewardMax,
    passwordResetEnabled: settings.passwordResetEnabled,
    emailVerificationRequired: settings.emailVerificationRequired,
    // 只暴露「配了哪个」，不暴露 client id、端点与 scope。
    oauthProviders: configuredOAuthProviders(settings),
  };
}
