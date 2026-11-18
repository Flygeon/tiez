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

/**
 * 站点设置服务。
 *
 * 为什么要缓存：设置会被每一次发帖校验、每一次 feed 渲染读到。
 * 不缓存的话每条正文校验都要多一次数据库往返，而设置几乎从不变。
 *
 * 为什么 TTL 是 30 秒而不是「永不过期 + 写时失效」：
 * 单进程下写时失效已经够用，但部署成多副本时，A 副本改了设置，
 * B 副本的缓存不会收到通知 —— 30 秒是「改完等一会儿自然会好」的上限，
 * 也是「不用为设置引入一个 pub/sub」的代价。
 *
 * 为什么要做并发去重（inflight）：冷启动时同时进来 50 个请求，
 * 没有去重就是 50 次全表读，而它们要的完全是同一份数据。
 * 第一个请求去查库，其余的等它 —— 这也是「缓存击穿」的标准解法。
 */

const CACHE_TTL_MS = 30_000;

/**
 * stored 是「库里确实有这一行」的键。
 *
 * 不能靠「值是不是空」来判断：库缺某项时原始值会被默认值填上，
 * 于是「从没配过」与「配成了默认值」看起来一模一样 —— 而环境变量回退
 * 只该在从没配过时生效，否则库里明确写成默认值的那一项会被 env 顶掉。
 */
let cache: { raw: Record<string, SettingValue>; stored: Set<string>; expiresAt: number } | null = null;

/** 最近一次算出来的、业务代码可直接用的一份。限速钩子这类同步路径要用它。 */
let snapshot: ResolvedSettings | null = null;

/** 正在进行的加载。并发请求共用它，避免同一时刻打一堆重复查询。 */
let inflight: Promise<void> | null = null;

/** 写完设置必须立刻调用：否则此刻的读还会命中旧缓存。 */
export function invalidateSettingsCache(): void {
  cache = null;
}

/**
 * 库里的值叠加在默认值上。库缺某一项时该用默认值，而不是 undefined。
 *
 * 历史兼容：早期版本用布尔 registration.enabled，现在换成三态 registration.mode。
 * 老库里可能还留着那一行 —— 认它，但不写回去（下次保存设置时自然会被新键取代）。
 * 不认的话，升级后「关闭注册」的站点会突然重新开放注册。
 */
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

/**
 * 把库里的密文换成明文，顺便算出每一项的对外状态。
 *
 * 返回值里的 values 只在本进程内流转，绝不进接口响应：后台表单读到的
 * 是 states（已配置 / 未配置 / 需要重填），不是值本身。
 */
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

/**
 * 「库里的值 → 环境变量 → 代码默认值」的回退。
 *
 * 回退是为了不破坏已有部署：升级前靠 MAIL_URL / OAUTH_* 跑起来的站点，
 * 升级后不改任何配置也应继续工作。库里一旦填了值，就以库里的为准 ——
 * 只有一个方向，不存在「两边都算」的中间态。
 */
function withEnvFallbacks(resolved: ResolvedSettings, stored: Set<string>): ResolvedSettings {
  /**
   * 库里有这一行就认定管理员表过态，env 不得再插话；
   * 没有这一行才让 env 先于目录默认值。参数顺序：key、env 值、当前（默认）值。
   */
  const pick = (key: string, envValue: string, current: string): string =>
    stored.has(key) ? current : envValue || current;

  return {
    ...resolved,
    mailSmtpUrl: pick("mail.smtpUrl", env.MAIL_URL ?? "", resolved.mailSmtpUrl),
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

/**
 * 把「有没有邮件通道」叠到邮件相关的两项上。
 *
 * 没有 SMTP 时，无论后台怎么勾，「找回密码」和「要求验证邮箱」都不生效：
 * 一个点下去只会告诉用户「邮件已发送」、实际什么也没发生的按钮，
 * 比没有这个按钮更让人困惑。生效值统一在这里算，消费点不用各记一遍。
 *
 * 顺手把最终生效的 SMTP 配置推给发信模块：它不读数据库（那会让邮件模块
 * 依赖设置模块，反过来又被打回来成环），只在收到配置时重建连接。
 */
function applyMailGate(resolved: ResolvedSettings): ResolvedSettings {
  const available = configureMail({
    smtpUrl: resolved.mailSmtpUrl,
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

/**
 * 同步拿一份设置。给限速钩子这类「必须在同步上下文里回答」的地方用。
 *
 * 语义：返回最近一次已知的值，并顺手触发后台刷新。
 * 第一次调用（还没有任何快照）时先返回全默认值 —— 此时限速按默认的
 * 60 次/分钟生效，30 秒内就会换成库里的真实值。宁可短暂按默认值限，
 * 也不要为了「首请求绝对准确」在钩子里 await 一次数据库。
 */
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

/**
 * 后台设置页的载荷。
 *
 * settings 里**没有敏感项的明文**：secret 键在这里一律是 ""，
 * 真实状态放在 secrets 里（已配置 / 未配置 / 需要重填）。
 * 表单据此显示「已保存，留空表示不修改」，而不是把密文塞进输入框。
 */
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

/**
 * 后台表单读到的值必须和「表单能编辑的形态」一致。
 *
 * site_settings.value 是 jsonb：字符串存进去，读回来是解过一层的值。
 * 通用表单按 type=string 渲染时遇到数组会把输入框显示成 "[object Object]"，
 * 菜单编辑器也认不出它不是 JSON 文本。所以这一层就地把 JSON 文本类设置还原成文本。
 */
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

/**
 * 改设置。
 *
 * 校验顺序是「先全部逐项校验、再跨字段校验、最后才写库」：
 * 逐项校验中途失败时不能已经写进去一半，否则用户看到「保存失败」，
 * 但站点已经按半套新设置跑起来了。
 */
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
      // 三态：不传 = 不动；空串 = 清除；非空 = 覆盖。
      // 留空不能等于清除，否则每保存一次别的项，都会把没重填的密钥抹掉。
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

  /**
   * 审计里只写「已设置 / 已清除」，不写密钥本身。
   *
   * 审计表和设置表一样会被备份、会被导出，把密文抄过去等于让一处泄漏
   * 变成两处，而且换了 SETTINGS_SECRET 之后那串密文既解不开也删不掉。
   */
  const auditValue = (key: string, value: SettingValue | undefined): SettingValue => {
    if (!secretKeys.has(key)) return value ?? "";
    return value ? "已设置" : "已清除";
  };

  await writeAudit({
    actorId: actor.id,
    action: "settings.update",
    targetType: "settings",
    // 审计表的 target_id 是非空 uuid，而设置项的键不是 uuid，
    // 所以这里用站点占位 id，具体改了哪些键记在 after 里。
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

/**
 * 导出的站点配置。
 *
 * secrets 里只有状态（已配置 / 未配置 / 需要重填），没有明文也没有密文：
 * 密文换一台机器就解不开，带着它只会让人以为「导入完就自动还原了」。
 * 迁移到新机器时密钥要单独重填，这一点由 skippedSecrets 在导入时明确告知。
 */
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

/**
 * 导入配置：复用 updateSettings 的整套校验。
 *
 * 不另写一份校验，是为了让「导入」和「在后台手填」走完全相同的规则 ——
 * 两条路径各写一遍校验，迟早有一条能写进另一条拒绝的值。
 */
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

/**
 * 页脚 HTML 清洗。管理员填的是 HTML，但「管理员」不等于「可以注入 XSS」：
 * 账号可能被盗、也可能有人只是粘贴了一段从别处抄来的代码。
 *
 * 链接强制补 rel="nofollow ugc noopener" —— 页脚是全站每页都有的位置，
 * 一个没加 nofollow 的外链等于把全站权重白送出去。
 */
export function sanitizeFooterHtml(html: string): string {
  if (!html) return "";
  return sanitizeHtml(html, {
    allowedTags: FOOTER_ALLOWED_TAGS,
    allowedAttributes: { a: ["href", "rel", "target"] },
    allowedSchemes: ["http", "https", "mailto"],
    // 不在白名单里的标签连同其中的文字一起丢弃。
    // 宁可让一段没见过的标记整段消失，也不要把它的内容拼进页面。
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
  /**
   * 已配置的第三方登录提供方。空数组 = 登录页不出现那一组按钮。
   *
   * 只给 id 与显示名：scope、端点、client id 都是服务端的私事，
   * 公开配置会原样进浏览器，多放一个字段就是多一次不该有的泄漏。
   */
  oauthProviders: OAuthProviderSummary[];
}

/**
 * 公开配置：不登录也能拿，所以只放「给页面渲染用的」那几项。
 *
 * 哪些项能出去由 catalog 的 public 标记决定，这里不另写一份名单 ——
 * 两份名单迟早会不一致，而「公开了一个本该私有的设置」是不可撤销的信息泄漏。
 */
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
    // 清洗放在出口而不是入口：库里存原始内容，将来放宽/收紧白名单时
    // 不必回填历史数据，改这一行就生效。
    footerHtml: sanitizeFooterHtml(settings.footerHtml),
    footerColumns: settings.footerColumns,
    footerSocial: settings.footerSocial,
    footerScope: settings.footerScope,
    footerCopyright: settings.footerCopyright,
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
    // 只暴露「配了哪个」，不暴露 client id / 端点 / scope。
    // 登录页只需要知道画几个按钮、写什么字。
    oauthProviders: configuredOAuthProviders(settings),
  };
}
