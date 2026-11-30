import { validationFailed } from "../../lib/errors.ts";

/** 站点设置目录唯一来源：默认值、类型、范围、分组、标签全在这里，别处不再写一份。 */

/** secret 与 string 校验规则相同，区别只在加密落库、可读回明文但不回显。 */
export type SettingType = "string" | "boolean" | "integer" | "enum" | "secret";

export type SettingValue = string | boolean | number;

/** 后台分组。分组的中文名也在目录里，前端不许另写一份。 */
export type SettingCategory =
  | "site"
  | "appearance"
  | "registration"
  | "content"
  | "limits"
  | "user"
  | "currency"
  | "mail"
  | "login"
  | "maintenance";

export const CATEGORY_LABELS: Readonly<Record<SettingCategory, string>> = {
  site: "站点信息",
  appearance: "外观",
  registration: "注册",
  content: "内容",
  limits: "访问限速",
  user: "用户",
  currency: "积分",
  mail: "邮件",
  login: "登录方式",
  maintenance: "维护",
};

export interface SettingDefinition {
  key: string;
  /** 后台界面上的标题。前端不自己写，避免两处文案不一致。 */
  label: string;
  type: SettingType;
  default: SettingValue;
  category: SettingCategory;
  /** 给读文档/排查的人看的一句话，也进后台接口的 payload。 */
  description?: string;
  /** integer 的下界（含）。 */
  min?: number;
  /** integer 的上界（含）。 */
  max?: number;
  /** string 的最大字符数。 */
  maxLength?: number;
  /** 允许留空。URL、页脚、统计脚本这类「没有就是没有」的项要用它。 */
  allowEmpty?: boolean;
  /** enum 的候选值。 */
  options?: readonly string[];
  /** enum 每个候选值的中文名。缺了就用原值。 */
  optionLabels?: Readonly<Record<string, string>>;
  /** 是否出现在 /api/public/config（未登录也能读）。 */
  public?: boolean;
  /** 附加的格式约束。url 走地址校验，navmenu 走站点导航菜单的 JSON 结构校验。 */
  format?: "url" | "navmenu" | "footer";
  /** 改完必须重启才生效：@fastify/oauth2 在启动时装配路由，listen 后不能再挂。 */
  requiresRestart?: boolean;
  /** 只在服务端消费、不进后台通用设置表单的项（例如由专门编辑器维护的 JSON）。 */
  hidden?: boolean;
  /** 只在另一项取到指定值时显示：邮件通道选 SMTP 就只露 SMTP 参数，选 Resend 就只露 Resend 参数。 */
  visibleWhen?: { key: string; equals: string };
}

export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  {
    key: "site.title",
    label: "站点名称",
    type: "string",
    default: "Tiez",
    category: "site",
    maxLength: 60,
    public: true,
    description: "出现在侧栏、页面标题与 feed 里。",
  },
  {
    key: "site.description",
    label: "站点描述",
    type: "string",
    default: "Tiez 论坛的最新主题",
    category: "site",
    maxLength: 200,
    public: true,
    description: "站点副标题，也用作首页与 feed 的描述。",
  },
  {
    key: "site.url",
    label: "站点地址",
    type: "string",
    default: "",
    category: "site",
    maxLength: 200,
    allowEmpty: true,
    public: true,
    format: "url",
    description: "对外可访问的地址，如 https://tiez.example.com。留空时用请求的 Host。",
  },
  {
    key: "site.keywords",
    label: "SEO 关键词",
    type: "string",
    default: "",
    category: "site",
    maxLength: 200,
    allowEmpty: true,
    public: true,
    description: "多个关键词用英文逗号分隔。",
  },
  {
    key: "site.navMenu",
    label: "顶栏导航菜单",
    type: "string",
    default: "[]",
    category: "site",
    allowEmpty: true,
    public: true,
    hidden: true,
    format: "navmenu",
    description:
      "顶栏左侧的可定制导航菜单，JSON 数组，含顶级项与可选的二级菜单。最多 8 个顶级项，每项最多 8 个子菜单。",
  },

  {
    key: "site.logoUrl",
    label: "站点 Logo 地址",
    type: "string",
    default: "",
    category: "appearance",
    maxLength: 500,
    allowEmpty: true,
    public: true,
    format: "url",
    description: "留空时侧栏用站点名首字母当牌子。",
  },
  {
    key: "site.faviconUrl",
    label: "Favicon 地址",
    type: "string",
    default: "",
    category: "appearance",
    maxLength: 500,
    allowEmpty: true,
    public: true,
    format: "url",
    description: "浏览器标签页图标，建议 48x48 以上的 PNG/ICO。",
  },
  {
    key: "site.footerHtml",
    label: "备案号 / 额外 HTML",
    type: "string",
    default: "",
    category: "appearance",
    maxLength: 2000,
    allowEmpty: true,
    public: true,
    description: "页脚最底部原样输出的一段 HTML，用于备案号。只放行链接和少量排版标签。",
  },
  {
    key: "site.footerColumns",
    label: "页脚分栏",
    type: "string",
    default: "[]",
    category: "appearance",
    allowEmpty: true,
    public: true,
    hidden: true,
    format: "footer",
    description:
      "页脚链接分栏，JSON 数组。最多 5 栏，每栏最多 12 个链接；链接地址只能是站内路径或 http(s) 外链。",
  },
  {
    key: "site.footerSocial",
    label: "页脚社交链接",
    type: "string",
    default: "[]",
    category: "appearance",
    allowEmpty: true,
    public: true,
    hidden: true,
    format: "footer",
    description: "页脚图标链接，JSON 数组。图标从内置清单里选，地址只能是 http(s) 外链或站内路径。",
  },
  {
    key: "site.footerScope",
    label: "页脚显示范围",
    type: "enum",
    default: "all",
    category: "appearance",
    options: ["all", "home", "off"],
    optionLabels: { all: "所有页面", home: "只在首页", off: "关闭页脚" },
    public: true,
    description: "「只在首页」时内页不留页脚，主内容更紧凑。",
  },
  {
    key: "site.footerCopyright",
    label: "页脚版权署名",
    type: "string",
    default: "",
    category: "appearance",
    maxLength: 120,
    allowEmpty: true,
    public: true,
    description: "显示为「© 年份 这里填的名字」。留空时用站点名称。",
  },
  {
    key: "site.railVisible",
    label: "显示首页右侧栏",
    type: "boolean",
    default: true,
    category: "appearance",
    public: true,
    description: "关闭后首页不再渲染右侧栏（社区状态、活跃成员、热门标签），主列表自动铺满宽度。",
  },

  {
    key: "registration.mode",
    label: "注册方式",
    type: "enum",
    default: "open",
    category: "registration",
    options: ["open", "invitation", "closed"],
    optionLabels: { open: "开放注册", invitation: "仅邀请", closed: "关闭注册" },
    public: true,
    description: "「仅邀请」需要邀请码才能注册。",
  },

  {
    key: "content.minPostLength",
    label: "正文最少字数",
    type: "integer",
    default: 2,
    category: "content",
    min: 1,
    max: 500,
  },
  {
    key: "content.maxPostLength",
    label: "正文最多字数",
    type: "integer",
    default: 60000,
    category: "content",
    min: 100,
    max: 200000,
  },
  {
    key: "content.maxTagsPerThread",
    label: "每帖最多标签数",
    type: "integer",
    default: 4,
    category: "content",
    min: 0,
    max: 10,
  },

  {
    key: "content.blockedWords",
    label: "敏感词",
    type: "string",
    default: "",
    category: "content",
    maxLength: 4000,
    allowEmpty: true,
    description: "每行一个，不区分大小写。命中即拒绝发布。",
  },
  {
    key: "content.newUserReviewWords",
    label: "新成员待审词",
    type: "string",
    default: "",
    category: "content",
    maxLength: 4000,
    allowEmpty: true,
    description: "每行一个。信任等级 0 的成员发的回复命中后自动隐藏，等维护者在举报队列里放行。",
  },
  {
    key: "content.newUserReplyIntervalSeconds",
    label: "新成员回复间隔（秒）",
    type: "integer",
    default: 30,
    category: "content",
    min: 0,
    max: 3600,
    description: "信任等级 0 的成员两次回复之间至少隔这么久，0 为不限。",
  },
  {
    key: "content.duplicateWindowMinutes",
    label: "重复内容拦截窗口（分钟）",
    type: "integer",
    default: 10,
    category: "content",
    min: 0,
    max: 1440,
    description: "同一人在窗口内发出与上一条完全相同的正文时拒绝，0 为不拦。",
  },

  {
    key: "user.handleChangeEnabled",
    label: "允许修改用户名",
    type: "boolean",
    default: false,
    category: "user",
    public: true,
    description:
      "默认关闭。用户名会出现在历史楼层与别人引用你的地方，改了之后那些地方会变成红链。",
  },

  {
    key: "user.avatarAllowExternal",
    label: "允许使用外链头像",
    type: "boolean",
    default: true,
    category: "user",
    public: true,
    description: "关闭后只能上传站内图片作为头像，不能再填外部图片地址。",
  },
  {
    key: "user.avatarMaxSizeKb",
    label: "头像大小上限（KB）",
    type: "integer",
    default: 512,
    category: "user",
    min: 16,
    max: 5120,
    public: true,
    description: "只作用于头像上传。帖子里的插图仍按 5 MB 上限。",
  },
  {
    key: "user.avatarFormats",
    label: "允许的头像格式",
    type: "enum",
    default: "all",
    category: "user",
    public: true,
    options: ["all", "png-jpeg", "png", "jpeg", "webp"],
    optionLabels: {
      all: "PNG / JPEG / WebP",
      "png-jpeg": "PNG / JPEG",
      png: "仅 PNG",
      jpeg: "仅 JPEG",
      webp: "仅 WebP",
    },
    description: "按文件头魔数判定，不看扩展名。SVG 与 GIF 不收。",
  },

  {
    key: "currency.enabled",
    label: "启用积分系统",
    type: "boolean",
    default: true,
    category: "currency",
    public: true,
    description: "关闭后钱包、签到、打赏入口全部隐藏，已有的余额与流水保留不删。",
  },
  {
    key: "currency.defaultCode",
    label: "默认货币",
    type: "string",
    default: "points",
    category: "currency",
    maxLength: 20,
    public: true,
    description: "签到、打赏、任务发放都记这一种。必须是「货币」列表里存在的代号。",
  },
  {
    key: "currency.earnDailyCap",
    label: "每日自动加分上限",
    type: "integer",
    default: 0,
    category: "currency",
    min: 0,
    max: 1000000,
    description: "发帖与获赞合计每天最多进账多少。填 0 表示不限。",
  },
  {
    key: "currency.checkInEnabled",
    label: "启用每日签到",
    type: "boolean",
    default: true,
    category: "currency",
    public: true,
  },
  {
    key: "currency.checkInBase",
    label: "签到基础奖励",
    type: "integer",
    default: 10,
    category: "currency",
    min: 0,
    max: 10000,
    public: true,
  },
  {
    key: "currency.checkInStreakBonus",
    label: "连续签到每日加成",
    type: "integer",
    default: 5,
    category: "currency",
    min: 0,
    max: 10000,
    public: true,
    description: "连续第 N 天在基础奖励上再加 (N-1) × 这个数，最多累计 6 天。",
  },
  {
    key: "currency.rewardEnabled",
    label: "允许帖子打赏",
    type: "boolean",
    default: true,
    category: "currency",
    public: true,
  },
  {
    key: "currency.rewardMin",
    label: "打赏下限",
    type: "integer",
    default: 1,
    category: "currency",
    min: 1,
    max: 100000,
    public: true,
  },
  {
    key: "currency.rewardMax",
    label: "打赏上限",
    type: "integer",
    default: 1000,
    category: "currency",
    min: 1,
    max: 1000000,
    public: true,
  },
  {
    key: "shop.redeemApiKey",
    label: "兑换接口密钥",
    type: "secret",
    default: "",
    allowEmpty: true,
    category: "currency",
    description:
      "外部兑换站调用 /api/redeem 时带在 X-Redeem-Key 头里。留空表示不允许外部核销兑换码。",
  },
  {
    key: "currency.timezoneOffset",
    label: "签到日界时区偏移（小时）",
    type: "integer",
    default: 8,
    category: "currency",
    min: -12,
    max: 14,
    description: "「今天」按这个偏移算。默认 +8，与中国时间一致。",
  },

  {
    key: "mail.passwordResetEnabled",
    label: "允许邮件找回密码",
    type: "boolean",
    default: true,
    category: "mail",
    public: true,
    description:
      "需要先有可用的邮件通道（下面几项，或环境变量 MAIL_URL / RESEND_API_KEY）才生效。没有邮件通道时这一项不会打开，登录页也就不会出现找回入口。",
  },
  {
    key: "mail.emailVerificationRequired",
    label: "要求验证邮箱",
    type: "boolean",
    default: false,
    category: "mail",
    public: true,
    description:
      "打开后未验证邮箱的账号只能读：不能发主题、不能回复。同样需要先有邮件通道。",
  },
  {
    key: "mail.provider",
    label: "邮件通道",
    type: "enum",
    default: "smtp",
    category: "mail",
    options: ["smtp", "resend"],
    optionLabels: { smtp: "SMTP", resend: "Resend" },
    description:
      "实际用哪条通道发信。两套凭据都能同时留着，切换只改这一项，不必清掉另一边的配置。",
  },
  {
    key: "mail.smtpUrl",
    label: "SMTP 连接串",
    type: "secret",
    default: "",
    category: "mail",
    allowEmpty: true,
    maxLength: 512,
    visibleWhen: { key: "mail.provider", equals: "smtp" },
    description:
      "形如 smtp://user:pass@host:587，密码可以写成 URL 的一部分。加密后存库、保存后不再回显：留空表示不修改，要清空用「清除」。",
  },
  {
    key: "mail.resendApiKey",
    label: "Resend API Key",
    type: "secret",
    default: "",
    category: "mail",
    allowEmpty: true,
    maxLength: 256,
    visibleWhen: { key: "mail.provider", equals: "resend" },
    description:
      "在 Resend 后台 API Keys 页创建，形如 re_xxxxxxxx。加密后存库、保存后不再回显：留空表示不修改，要清空用「清除」。发件地址的域名必须先在 Resend 验证过。",
  },
  {
    key: "mail.from",
    label: "发件人",
    type: "string",
    default: "",
    category: "mail",
    allowEmpty: true,
    maxLength: 200,
    description:
      "形如 显示名 <no-reply@example.com>，地址的域名必须是当前通道能发的（Resend 要求先在后台验证）。留空时用环境变量 MAIL_FROM。",
  },
  {
    key: "mail.log",
    label: "开发期把邮件打到日志",
    type: "boolean",
    default: false,
    category: "mail",
    description:
      "只在非生产环境生效：没有 SMTP 时把邮件投进进程内信箱并打日志，便于本地调试。生产环境一律忽略。",
  },

  {
    key: "login.github.clientId",
    label: "GitHub Client ID",
    type: "string",
    default: "",
    category: "login",
    allowEmpty: true,
    maxLength: 128,
    requiresRestart: true,
    description: "GitHub OAuth App 的 Client ID。与下面一项都填了才会出现「GitHub 登录」按钮。",
  },
  {
    key: "login.github.clientSecret",
    label: "GitHub Client Secret",
    type: "secret",
    default: "",
    category: "login",
    allowEmpty: true,
    maxLength: 256,
    requiresRestart: true,
    description: "加密后存库、保存后不再回显：留空表示不修改，要清空用「清除」。",
  },
  {
    key: "login.oidc.issuer",
    label: "OIDC Issuer",
    type: "string",
    default: "",
    category: "login",
    allowEmpty: true,
    maxLength: 256,
    format: "url",
    requiresRestart: true,
    description: "能取到 /.well-known/openid-configuration 的地址，例如 https://accounts.google.com。",
  },
  {
    key: "login.oidc.clientId",
    label: "OIDC Client ID",
    type: "string",
    default: "",
    category: "login",
    allowEmpty: true,
    maxLength: 128,
    requiresRestart: true,
  },
  {
    key: "login.oidc.clientSecret",
    label: "OIDC Client Secret",
    type: "secret",
    default: "",
    category: "login",
    allowEmpty: true,
    maxLength: 256,
    requiresRestart: true,
    description: "加密后存库、保存后不再回显：留空表示不修改，要清空用「清除」。",
  },
  {
    key: "login.oidc.name",
    label: "OIDC 按钮名称",
    type: "string",
    default: "SSO",
    category: "login",
    maxLength: 32,
    description: "登录页按钮上显示的名字，按提供方改（例如「Google」「公司 SSO」）。",
  },
  {
    key: "login.webauthn.rpId",
    label: "通行密钥 RP ID",
    type: "string",
    default: "",
    category: "login",
    allowEmpty: true,
    maxLength: 253,
    description:
      "通行密钥绑定的域名，必须是浏览器地址栏域名的可注册后缀。留空取站点地址的主机名；换它等于换身份，已注册的凭据会全部失效。",
  },
  {
    key: "login.webauthn.rpName",
    label: "通行密钥显示名",
    type: "string",
    default: "",
    category: "login",
    allowEmpty: true,
    maxLength: 64,
    description: "认证器弹窗里显示的站点名。留空用站点名称。",
  },
  {
    key: "login.webauthn.origin",
    label: "通行密钥允许的来源",
    type: "string",
    default: "",
    category: "login",
    allowEmpty: true,
    maxLength: 256,
    format: "url",
    description: "必须与浏览器地址栏完全一致（含端口）。留空用 WEB_ORIGIN。",
  },

  {
    key: "rateLimit.enabled",
    label: "启用限速",
    type: "boolean",
    default: true,
    category: "limits",
    description: "关掉之后所有接口不再限速。只建议在内网或压测时临时关闭。",
  },
  {
    key: "rateLimit.windowMs",
    label: "限速时间窗（毫秒）",
    type: "integer",
    default: 60000,
    category: "limits",
    min: 1000,
    max: 3600000,
  },
  {
    key: "rateLimit.max",
    label: "每个时间窗的请求数",
    type: "integer",
    default: 60,
    category: "limits",
    min: 1,
    max: 100000,
    description: "未登录访客的上限；登录用户按下面的倍数放宽。",
  },
  {
    key: "rateLimit.authMultiplier",
    label: "登录用户的限速倍数",
    type: "integer",
    default: 2,
    category: "limits",
    min: 1,
    max: 100,
  },

  {
    key: "audit.retentionDays",
    label: "审计日志保留天数",
    type: "integer",
    default: 180,
    category: "maintenance",
    min: 30,
    max: 3650,
    description: "更早的审计日志可以在后台手动清理。日志本身只增不改，清理也必须留痕。",
  },
];

export const SETTING_BY_KEY: ReadonlyMap<string, SettingDefinition> = new Map(
  SETTING_DEFINITIONS.map((definition) => [definition.key, definition]),
);

/** 全量默认值。数据库里还没有任何一行时，站点按这一份跑。 */
export function defaultSettings(): Record<string, SettingValue> {
  const out: Record<string, SettingValue> = {};
  for (const definition of SETTING_DEFINITIONS) out[definition.key] = definition.default;
  return out;
}

/** 业务代码真正消费的那一份。字段名是给人读的，键名是给库用的。 */
export interface ResolvedSettings {
  siteTitle: string;
  siteDescription: string;
  siteUrl: string;
  siteKeywords: string;
  /** 顶栏导航菜单的 JSON 字符串，由专门的编辑器解析后渲染。 */
  navMenu: string;
  logoUrl: string;
  faviconUrl: string;
  footerHtml: string;
  /** 页脚分栏的 JSON 字符串，由专门的编辑器维护。 */
  footerColumns: string;
  /** 页脚社交图标的 JSON 字符串。 */
  footerSocial: string;
  footerScope: "all" | "home" | "off";
  /** 版权署名，留空时前端回落到站点名称。 */
  footerCopyright: string;
  /** 首页是否渲染右侧栏。关掉后主列表铺满宽度。 */
  railVisible: boolean;
  registrationMode: "open" | "invitation" | "closed";
  /** registration.mode === "open"。旧字段名保留，调用点不必都改。 */
  registrationEnabled: boolean;
  minPostLength: number;
  maxPostLength: number;
  maxTagsPerThread: number;
  /** 已按行拆好、去空白、转小写 */
  blockedWords: string[];
  newUserReviewWords: string[];
  newUserReplyIntervalSeconds: number;
  duplicateWindowMinutes: number;
  rateLimitEnabled: boolean;
  rateLimitWindowMs: number;
  rateLimitMax: number;
  rateLimitAuthMultiplier: number;
  /** 普通用户能否自己改用户名。默认关，改名会打断引用与历史楼层的署名。 */
  handleChangeEnabled: boolean;
  /** 是否允许把外链地址填成头像。关闭时只接受上传的站内图片。 */
  avatarAllowExternal: boolean;
  /** 头像上传的大小上限（KB）。 */
  avatarMaxSizeKb: number;
  /** 允许的头像格式枚举值，由上传模块映射成具体的 MIME 白名单。 */
  avatarFormats: string;
  currencyEnabled: boolean;
  currencyDefaultCode: string;
  earnDailyCap: number;
  checkInEnabled: boolean;
  checkInBase: number;
  checkInStreakBonus: number;
  rewardEnabled: boolean;
  rewardMin: number;
  rewardMax: number;
  timezoneOffset: number;
  /** 审计日志保留天数，只影响后台清理时的默认截止时间。 */
  auditRetentionDays: number;
  /** 下面两项是生效值：没配 MAIL_URL 时恒为 false。 */
  passwordResetEnabled: boolean;
  emailVerificationRequired: boolean;
  /** 下面这些是解密后的明文，只活在服务端内存，绝不进 PublicConfig。 */
  mailProvider: "smtp" | "resend";
  mailSmtpUrl: string;
  mailResendApiKey: string;
  /** 外部兑换站核销兑换码用的密钥；空 = 关闭外部核销 */
  shopRedeemApiKey: string;
  mailFrom: string;
  mailLog: boolean;
  oauthGithubClientId: string;
  oauthGithubClientSecret: string;
  oauthOidcIssuer: string;
  oauthOidcClientId: string;
  oauthOidcClientSecret: string;
  oauthOidcName: string;
  webauthnRpId: string;
  webauthnRpName: string;
  webauthnOrigin: string;
}

/** jsonb 读回来已解一层，是字符串就当 JSON 文本，是对象就重新序列化。 */
function toJsonString(value: SettingValue | undefined, fallback: string): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return fallback;
  try {
    return JSON.stringify(value);
  } catch {
    return fallback;
  }
}

/** 页脚显示范围的三值归一化：认不出的值一律当作「全部页面」，别让页脚凭空消失。 */
function footerScopeOf(value: SettingValue | undefined): ResolvedSettings["footerScope"] {
  return value === "home" || value === "off" ? value : "all";
}

function wordList(value: SettingValue | undefined): string[] {
  return String(value ?? "")
    .split("\n")
    .map((word) => word.trim().toLowerCase())
    .filter((word) => word.length > 0);
}

export function toResolved(raw: Record<string, SettingValue>): ResolvedSettings {
  const mode = String(raw["registration.mode"]);
  const registrationMode: ResolvedSettings["registrationMode"] =
    mode === "invitation" || mode === "closed" ? mode : "open";
  return {
    siteTitle: String(raw["site.title"]),
    siteDescription: String(raw["site.description"]),
    siteUrl: String(raw["site.url"] ?? ""),
    siteKeywords: String(raw["site.keywords"] ?? ""),
    navMenu: toJsonString(raw["site.navMenu"], "[]"),
    logoUrl: String(raw["site.logoUrl"] ?? ""),
    faviconUrl: String(raw["site.faviconUrl"] ?? ""),
    footerHtml: String(raw["site.footerHtml"] ?? ""),
    footerColumns: toJsonString(raw["site.footerColumns"], "[]"),
    footerSocial: toJsonString(raw["site.footerSocial"], "[]"),
    footerScope: footerScopeOf(raw["site.footerScope"]),
    footerCopyright: String(raw["site.footerCopyright"] ?? ""),
    // 缺省 true：没存过这一项的历史站点仍然显示右栏，与加这个开关之前一致。
    railVisible: raw["site.railVisible"] !== false,
    registrationMode,
    registrationEnabled: registrationMode === "open",
    minPostLength: Number(raw["content.minPostLength"]),
    maxPostLength: Number(raw["content.maxPostLength"]),
    maxTagsPerThread: Number(raw["content.maxTagsPerThread"]),
    blockedWords: wordList(raw["content.blockedWords"]),
    newUserReviewWords: wordList(raw["content.newUserReviewWords"]),
    newUserReplyIntervalSeconds: Number(raw["content.newUserReplyIntervalSeconds"] ?? 30),
    duplicateWindowMinutes: Number(raw["content.duplicateWindowMinutes"] ?? 10),
    rateLimitEnabled: raw["rateLimit.enabled"] !== false,
    rateLimitWindowMs: Number(raw["rateLimit.windowMs"]),
    rateLimitMax: Number(raw["rateLimit.max"]),
    rateLimitAuthMultiplier: Number(raw["rateLimit.authMultiplier"]),
    handleChangeEnabled: raw["user.handleChangeEnabled"] === true,
    avatarAllowExternal: raw["user.avatarAllowExternal"] !== false,
    avatarMaxSizeKb: Number(raw["user.avatarMaxSizeKb"] ?? 512),
    avatarFormats: String(raw["user.avatarFormats"] ?? "all"),
    currencyEnabled: raw["currency.enabled"] !== false,
    currencyDefaultCode: String(raw["currency.defaultCode"] ?? "points"),
    earnDailyCap: Number(raw["currency.earnDailyCap"] ?? 0),
    checkInEnabled: raw["currency.checkInEnabled"] !== false,
    checkInBase: Number(raw["currency.checkInBase"] ?? 10),
    checkInStreakBonus: Number(raw["currency.checkInStreakBonus"] ?? 5),
    rewardEnabled: raw["currency.rewardEnabled"] !== false,
    rewardMin: Number(raw["currency.rewardMin"] ?? 1),
    rewardMax: Number(raw["currency.rewardMax"] ?? 1000),
    timezoneOffset: Number(raw["currency.timezoneOffset"] ?? 8),
    auditRetentionDays: Number(raw["audit.retentionDays"] ?? 180),
    // 这里的原值是「意图」，生效值由 service 叠上「有没有邮件通道」再算一次。
    passwordResetEnabled: raw["mail.passwordResetEnabled"] !== false,
    emailVerificationRequired: raw["mail.emailVerificationRequired"] === true,
    // 敏感项传进来已是明文，空串统一表示未设置，回退环境变量由 service 负责。
    mailProvider: raw["mail.provider"] === "resend" ? "resend" : "smtp",
    mailSmtpUrl: String(raw["mail.smtpUrl"] ?? ""),
    mailResendApiKey: String(raw["mail.resendApiKey"] ?? ""),
    shopRedeemApiKey: String(raw["shop.redeemApiKey"] ?? ""),
    mailFrom: String(raw["mail.from"] ?? ""),
    mailLog: raw["mail.log"] === true,
    oauthGithubClientId: String(raw["login.github.clientId"] ?? ""),
    oauthGithubClientSecret: String(raw["login.github.clientSecret"] ?? ""),
    oauthOidcIssuer: String(raw["login.oidc.issuer"] ?? ""),
    oauthOidcClientId: String(raw["login.oidc.clientId"] ?? ""),
    oauthOidcClientSecret: String(raw["login.oidc.clientSecret"] ?? ""),
    oauthOidcName: String(raw["login.oidc.name"] ?? ""),
    webauthnRpId: String(raw["login.webauthn.rpId"] ?? ""),
    webauthnRpName: String(raw["login.webauthn.rpName"] ?? ""),
    webauthnOrigin: String(raw["login.webauthn.origin"] ?? ""),
  };
}

/** 把界面传来的值收成合法值：数字字符串与 "false" 都要转成真类型，未知键直接拒绝。 */
export function coerceSettingValue(definition: SettingDefinition, raw: unknown): SettingValue {
  if (definition.type === "boolean") {
    if (typeof raw === "boolean") return raw;
    if (raw === "true") return true;
    if (raw === "false") return false;
    throw validationFailed(definition.label + "只能是是或否", [
      { field: definition.key, message: "类型不正确" },
    ]);
  }

  if (definition.type === "integer") {
    const value = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? ""), 10);
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      throw validationFailed(definition.label + "必须是整数", [
        { field: definition.key, message: "必须是整数" },
      ]);
    }
    if (definition.min !== undefined && value < definition.min) {
      throw validationFailed(definition.label + "不能小于 " + definition.min, [
        { field: definition.key, message: "不能小于 " + definition.min },
      ]);
    }
    if (definition.max !== undefined && value > definition.max) {
      throw validationFailed(definition.label + "不能大于 " + definition.max, [
        { field: definition.key, message: "不能大于 " + definition.max },
      ]);
    }
    return value;
  }

  if (definition.type === "enum") {
    const value = String(raw ?? "").trim();
    if (!definition.options || !definition.options.includes(value)) {
      throw validationFailed(definition.label + "只能是 " + (definition.options ?? []).join("、"), [
        { field: definition.key, message: "不在可选范围内" },
      ]);
    }
    return value;
  }

  if (typeof raw !== "string") {
    throw validationFailed(definition.label + "必须是文本", [
      { field: definition.key, message: "类型不正确" },
    ]);
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    if (definition.allowEmpty) return "";
    throw validationFailed(definition.label + "不能为空", [
      { field: definition.key, message: "不能为空" },
    ]);
  }
  if (definition.maxLength !== undefined && trimmed.length > definition.maxLength) {
    throw validationFailed(definition.label + "不能超过 " + definition.maxLength + " 个字符", [
      { field: definition.key, message: "不能超过 " + definition.maxLength + " 个字符" },
    ]);
  }
  if (definition.format === "url" && !isAllowedUrl(trimmed)) {
    throw validationFailed(definition.label + "必须是 http(s) 地址或站内路径", [
      { field: definition.key, message: "地址格式不正确" },
    ]);
  }
  if (definition.format === "navmenu") {
    validateNavMenuJson(trimmed);
  }
  if (definition.format === "footer") {
    if (definition.key === "site.footerColumns") validateFooterColumns(trimmed);
    else validateFooterSocial(trimmed);
  }
  return trimmed;
}

/** 页脚分栏的数量上限。页脚一行放三栏最舒展，五栏已经是极限。 */
export const FOOTER_MAX_COLUMNS = 5;
/** 单栏最多几个链接。 */
export const FOOTER_MAX_LINKS = 12;
/** 社交图标最多几个。 */
export const FOOTER_MAX_SOCIAL = 6;

/** 页脚图标清单，与前端 lib/footer.ts 的 FOOTER_ICONS 一一对应，未知名字前端会跳过。 */
export const FOOTER_ICON_NAMES = [
  "github",
  "twitter",
  "mail",
  "rss",
  "link",
  "globe",
  "message",
  "telegram",
] as const;

/** 页脚分栏 JSON 校验，结构 [{ id?, title, links: [{ label, href }] }]。 */
function validateFooterColumns(raw: string): void {
  const list = parseFooterJson(raw, "页脚分栏");
  if (list.length > FOOTER_MAX_COLUMNS) {
    throw validationFailed("页脚最多 " + FOOTER_MAX_COLUMNS + " 栏", [
      { field: "site.footerColumns", message: "分栏超过上限 " + FOOTER_MAX_COLUMNS },
    ]);
  }
  list.forEach((column, index) => {
    const at = "第 " + (index + 1) + " 栏";
    if (typeof column !== "object" || column === null) {
      throw validationFailed("页脚分栏项必须是对象（" + at + "）", [
        { field: "site.footerColumns", message: "分栏不是对象" },
      ]);
    }
    const node = column as Record<string, unknown>;
    if (typeof node.title !== "string" || node.title.trim().length === 0) {
      throw validationFailed(at + "需要一个标题", [
        { field: "site.footerColumns", message: "缺少栏目标题" },
      ]);
    }
    if (!Array.isArray(node.links)) {
      throw validationFailed(at + "的链接必须是数组", [
        { field: "site.footerColumns", message: "links 不是数组" },
      ]);
    }
    if (node.links.length > FOOTER_MAX_LINKS) {
      throw validationFailed(at + "最多 " + FOOTER_MAX_LINKS + " 个链接", [
        { field: "site.footerColumns", message: "链接超过上限 " + FOOTER_MAX_LINKS },
      ]);
    }
    node.links.forEach((link, linkIndex) => {
      const where = at + "第 " + (linkIndex + 1) + " 个链接";
      if (typeof link !== "object" || link === null) {
        throw validationFailed(where + "必须是对象", [
          { field: "site.footerColumns", message: "链接不是对象" },
        ]);
      }
      const entry = link as Record<string, unknown>;
      if (typeof entry.label !== "string" || entry.label.trim().length === 0) {
        throw validationFailed(where + "需要名称", [
          { field: "site.footerColumns", message: "链接缺少名称" },
        ]);
      }
      if (typeof entry.href !== "string" || !isAllowedUrl(entry.href)) {
        throw validationFailed(where + "的地址必须是站内路径或 http(s)", [
          { field: "site.footerColumns", message: "链接地址格式不正确" },
        ]);
      }
    });
  });
}

/** 社交图标链接：每项 { icon, label, href }，icon 必须来自内置清单。 */
function validateFooterSocial(raw: string): void {
  const list = parseFooterJson(raw, "页脚社交链接");
  if (list.length > FOOTER_MAX_SOCIAL) {
    throw validationFailed("页脚最多 " + FOOTER_MAX_SOCIAL + " 个社交链接", [
      { field: "site.footerSocial", message: "社交链接超过上限 " + FOOTER_MAX_SOCIAL },
    ]);
  }
  list.forEach((item, index) => {
    const at = "第 " + (index + 1) + " 个社交链接";
    if (typeof item !== "object" || item === null) {
      throw validationFailed(at + "必须是对象", [
        { field: "site.footerSocial", message: "项不是对象" },
      ]);
    }
    const node = item as Record<string, unknown>;
    if (typeof node.icon !== "string" || !(FOOTER_ICON_NAMES as readonly string[]).includes(node.icon)) {
      throw validationFailed(at + "的图标不在可选清单里", [
        { field: "site.footerSocial", message: "图标不可用" },
      ]);
    }
    if (typeof node.label !== "string" || node.label.trim().length === 0) {
      throw validationFailed(at + "需要名称", [
        { field: "site.footerSocial", message: "缺少名称" },
      ]);
    }
    if (typeof node.href !== "string" || !isAllowedUrl(node.href)) {
      throw validationFailed(at + "的地址必须是站内路径或 http(s)", [
        { field: "site.footerSocial", message: "链接地址格式不正确" },
      ]);
    }
  });
}

/** 页脚两个 JSON 设置共用的解析步骤：空串当空数组，坏 JSON 报同一个字段。 */
function parseFooterJson(raw: string, label: string): unknown[] {
  if (raw.length === 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw validationFailed(label + "必须是合法的 JSON", [
      { field: label, message: "JSON 解析失败" },
    ]);
  }
  if (!Array.isArray(parsed)) {
    throw validationFailed(label + "必须是一个数组", [
      { field: label, message: "根节点不是数组" },
    ]);
  }
  return parsed;
}

/** 顶栏导航菜单的数量上限，必须在服务端落实，前端禁用按钮拦不住直接调用。 */
export const NAV_MENU_MAX_ITEMS = 8;
/** 单个顶级项下最多能挂几个二级菜单。 */
export const NAV_MENU_MAX_CHILDREN = 8;

/** 导航菜单是结构化 JSON，固定两级且每项须有 href 或 children，服务端必须校验。 */
function validateNavMenuJson(raw: string): void {
  if (raw.length === 0) return; // allowEmpty：空菜单 = 顶栏不渲染自定义项
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw validationFailed("导航菜单必须是合法的 JSON", [
      { field: "site.navMenu", message: "JSON 解析失败" },
    ]);
  }
  if (!Array.isArray(parsed)) {
    throw validationFailed("导航菜单必须是一个数组", [
      { field: "site.navMenu", message: "根节点不是数组" },
    ]);
  }
  if (parsed.length > NAV_MENU_MAX_ITEMS) {
    throw validationFailed("导航菜单最多 " + NAV_MENU_MAX_ITEMS + " 个顶级项", [
      { field: "site.navMenu", message: "顶级项超过上限 " + NAV_MENU_MAX_ITEMS },
    ]);
  }
  const walk = (items: unknown[], path: string, depth: number): void => {
    items.forEach((item, index) => {
      const at = path + "[" + index + "]";
      if (typeof item !== "object" || item === null) {
        throw validationFailed("导航菜单项必须是对象（" + at + "）", [
          { field: "site.navMenu", message: "项不是对象" },
        ]);
      }
      const node = item as Record<string, unknown>;
      if (typeof node.label !== "string" || node.label.trim().length === 0) {
        throw validationFailed("导航菜单项需要 label（" + at + "）", [
          { field: "site.navMenu", message: "缺少 label" },
        ]);
      }
      const hasHref = typeof node.href === "string" && node.href.length > 0;
      const children = node.children;
      const hasChildren = Array.isArray(children) && children.length > 0;
      if (!hasHref && !hasChildren) {
        throw validationFailed("导航菜单项需要 href 或 children 至少其一（" + at + "）", [
          { field: "site.navMenu", message: "href 与 children 皆缺" },
        ]);
      }
      // @me 是前端令牌（当前用户主页），不是 URL，单独放行。
      if (hasHref && node.href !== "@me" && !isAllowedUrl(node.href as string)) {
        throw validationFailed("导航菜单的链接必须是站内路径或 http(s)（" + at + "）", [
          { field: "site.navMenu", message: "链接格式不正确" },
        ]);
      }
      if (children !== undefined) {
        if (!Array.isArray(children)) {
          throw validationFailed("导航菜单的 children 必须是数组（" + at + "）", [
            { field: "site.navMenu", message: "children 不是数组" },
          ]);
        }
        // 空数组等于「没有下级」：编辑器会给每个二级项也序列化 children: []。
        if (children.length > 0) {
          if (depth >= 1) {
            throw validationFailed("导航菜单只支持两级（" + at + "）", [
              { field: "site.navMenu", message: "出现三级菜单" },
            ]);
          }
          if (children.length > NAV_MENU_MAX_CHILDREN) {
            throw validationFailed(
              "单个菜单项最多 " + NAV_MENU_MAX_CHILDREN + " 个子菜单（" + at + "）",
              [{ field: "site.navMenu", message: "子菜单超过上限 " + NAV_MENU_MAX_CHILDREN }],
            );
          }
          walk(children, at + ".children", depth + 1);
        }
      }
    });
  };
  walk(parsed, "root", 0);
}

/** 只放行 http/https 与站内绝对路径，javascript: 与 data: 一律拒绝。 */
function isAllowedUrl(value: string): boolean {
  if (value.startsWith("/")) return !value.startsWith("//");
  return /^https?:\/\/[^\s]+$/i.test(value);
}
