/**
 * API 响应类型。逐步迁往 packages/shared（@tiez/shared，前后端共用、后端 satisfies 校验）；
 * 尚未迁的仍手写在这里，契约变更改这里。不从 apps/api 直接导入，避免构建期耦合。
 */

export interface Board {
  id: string;
  slug: string;
  name: string;
  summary: string;
  position: number;
  threadCount: number;
}

/** 已迁到 @tiez/shared 的接口类型：后端按同一份 satisfies 校验，这里只转出，别处照旧从 @/lib/types 引 */
import type { ProfilePost, ProfileThread, ThreadKind, ThreadListItem } from "@tiez/shared";
export type {
  ActivityItem,
  ActivityResponse,
  FollowTopicsResponse,
  LeaderboardEntry,
  LeaderboardRange,
  LeaderboardResponse,
  NotifyPrefKind,
  NotifyPrefsResponse,
  ProfilePost,
  ProfileThread,
  PushKeyResponse,
  ShopCodeItem,
  ShopEffect,
  ShopItem,
  ShopPurchaseInput,
  ShopPurchaseResponse,
  ShopResponse,
  ThreadAuthor,
  ThreadKind,
  ThreadListItem,
  ThreadPickResponse,
  ThreadTag,
} from "@tiez/shared";
import type { ThreadAuthor } from "@tiez/shared";

export interface BoardsResponse {
  boards: Board[];
}

export interface ThreadsResponse {
  threads: ThreadListItem[];
  nextCursor: string | null;
}


export interface PostAuthor extends ThreadAuthor {
  role: string;
  trustLevel: number;
}

export interface PostReference {
  id: string;
  floor: number;
  handle: string;
}

export interface QuoteReference extends PostReference {
  bodyText: string;
}

export type PostState = "visible" | "hidden" | "deleted";

/** 一个楼层的点赞状态。count 是总数，mine 是「我赞过没有」。 */
export interface ReactionSummary {
  count: number;
  mine: boolean;
}

export interface Post {
  id: string;
  floor: number;
  /** 服务端渲染并清洗后的 HTML，直接展示 */
  bodyHtml: string;
  /** 用户写的 Markdown 原文，编辑框回填用 */
  bodyMd: string;
  state: PostState;
  isThreadAuthor: boolean;
  /** 作者被当前登录者屏蔽：折叠显示 */
  authorBlocked?: boolean;
  /** ISO 8601 UTC */
  createdAt: string;
  /** ISO 8601 UTC */
  editedAt: string | null;
  editCount: number;
  author: PostAuthor;
  replyTo: PostReference | null;
  quote: QuoteReference | null;
  reaction: ReactionSummary;
  /** 能不能改/删由服务端算好，前端不重算规则，按钮显隐不承担安全职责 */
  canEdit: boolean;
  canDelete: boolean;
  /** 这一层收到的打赏，最新在前。没人打赏时是空数组。 */
  rewards: Array<{
    id: string;
    amount: number;
    currencyCode: string;
    message: string | null;
    fromHandle: string;
    createdAt: string;
  }>;
}

/** 当前登录者在主题里的身份。未登录时为 null。 */
export interface ThreadViewer {
  id: string;
  handle: string;
  role: string;
  capabilities: string[];
}

export type PollVisibility = "public" | "after_vote" | "author_only";

/** 投票的一个选项及其得票数。votes 为 null 表示对当前查看者隐藏。 */
export interface PollOption {
  id: string;
  label: string;
  votes: number | null;
}

/** 投票快照。只有投票帖有，其余主题为 null。 */
export interface PollPayload {
  options: PollOption[];
  totalVotes: number | null;
  /** 当前登录者投的选项；未登录或没投过为 null。 */
  myOptionId: string | null;
  visibility: PollVisibility;
  /** 票数是否已对当前查看者公开。 */
  revealed: boolean;
}

export interface LotteryPayload {
  prize: string;
  winnerCount: number;
  entryCount: number;
  joined: boolean;
  drawnAt: string | null;
  winners: Array<{ handle: string; displayName: string }>;
  canDraw: boolean;
}

export interface ThreadDetailResponse {
  thread: ThreadListItem;
  poll: PollPayload | null;
  lottery?: LotteryPayload | null;
  minTrustLevel?: number;
  gateLocked?: boolean;
  /** 当前登录者在**这个板块**里的维护权（板块版主的角色仍是 member）。 */
  canModerate: boolean;
  bookmarked?: boolean;
  posts: Post[];
  hasMorePosts?: boolean;
  nextPostCursor?: number | null;
  viewer: ThreadViewer | null;
}

export interface BookmarkItem {
  threadId: string;
  threadNumber: number;
  title: string;
  postCount: number;
  viewCount: number;
  lastPostedAt: string;
  bookmarkedAt: string;
  board: { slug: string; name: string };
  author: { handle: string; displayName: string };
}

export interface BookmarksResponse {
  bookmarks: BookmarkItem[];
}

export interface ThreadPostsResponse {
  posts: Post[];
  hasMorePosts: boolean;
  nextPostCursor: number | null;
}

export type ThreadSort = "recent" | "newest" | "most_replied";
export type ThreadFilter = "all" | "featured" | "solved" | "following";

/** GET /api/auth/me 与注册、登录返回的用户。未登录时 me 返回 user: null。 */
export interface SessionUser {
  id: string;
  handle: string;
  displayName: string;
  /** null = 还没绑定邮箱。 */
  email?: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
  role: string;
  status: string;
  trustLevel: number;
  /** 邮箱是否已验证。没配邮件通道时注册即视为已验证。 */
  emailVerified: boolean;
  emailNotify?: boolean;
  /** 已提交待确认的新邮箱；null = 没有正在进行的改邮箱流程。 */
  pendingEmail: string | null;
  /** 有没有设过密码。OAuth 建出来的账号没有，设置页据此决定要不要显示改密码。 */
  hasPassword: boolean;
  capabilities: string[];
}

export interface MeResponse {
  user: SessionUser | null;
}

/** 注册、登录成功后的响应。 */
export interface AuthResponse {
  user: SessionUser;
}

/** 一个可用的第三方登录提供方（登录页按钮用）。 */
export interface OAuthProviderInfo {
  id: string;
  name: string;
}

/** 已绑定的第三方账号（个人设置页用）。 */
export interface OAuthAccountSummary {
  provider: string;
  name: string;
  createdAt: string;
  lastLoginAt: string | null;
}

/** 通行密钥列表项。 */
export interface PasskeySummary {
  id: string;
  name: string;
  /** singleDevice | multiDevice。multiDevice 通常意味着它跟着云同步。 */
  deviceType: string;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

/** POST /api/threads 的响应。 */
export interface CreatedThreadResponse {
  threadId: string;
  threadNumber: number;
  postId: string;
  floor: number;
}

export interface CreateThreadInput {
  boardId: string;
  title: string;
  bodyMd: string;
  tags: string[];
  kind?: ThreadKind;
  /** 只有投票帖有值，顺序即展示顺序。 */
  pollOptions?: string[];
  pollVisibility?: PollVisibility;
}

export interface CreatePostInput {
  bodyMd: string;
  replyToId?: string | null;
  quotePostId?: string | null;
}

export interface ValidationProblem {
  field: string;
  message: string;
}

/* ---------- 检索 ---------- */

export type SearchSort = "relevance" | "newest";

export interface SearchResultItem {
  id: string;
  number: number;
  title: string;
  /** 带 <mark> 的片段服务端已转义，前端直接 dangerouslySetInnerHTML */
  highlight: string;
  postCount: number;
  viewCount: number;
  isSolved: boolean;
  solvedPostId: string | null;
  isFeatured: boolean;
  isPinned: boolean;
  lastPostedAt: string;
  createdAt: string;
  board: { slug: string; name: string };
  author: { handle: string; displayName: string; avatarUrl?: string | null };
  rank: number;
}

export interface SearchResponse {
  results: SearchResultItem[];
  users?: Array<{ handle: string; displayName: string }>;
  nextCursor: string | null;
  total: number | null;
}

export interface SuggestResponse {
  titles: Array<{ id: string; title: string }>;
  tags: Array<{ slug: string; name: string; usageCount: number }>;
  users: Array<{ handle: string; displayName: string }>;
}

/* ---------- 通知与订阅 ---------- */

export type NotifyKind =
  | "reply"
  | "mention"
  | "thread_post"
  | "badge"
  | "moderation"
  | "reward"
  | "follow"
  | "watched";

export interface NotificationItem {
  id: string;
  kind: NotifyKind;
  isRead: boolean;
  createdAt: string;
  actor: { handle: string; displayName: string; avatarUrl?: string | null } | null;
  thread: { id: string; number: number; title: string } | null;
  post: { id: string; floor: number } | null;
}

export interface NotificationsResponse {
  notifications: NotificationItem[];
  nextCursor: string | null;
  unread: number;
}

export interface UnreadCountResponse {
  unread: number;
}

export type SubscriptionMode = "watching" | "tracking" | "normal" | "muted";

export interface SubscriptionResponse {
  mode: SubscriptionMode | null;
}

export interface SubscriptionsResponse {
  subscriptions: Array<{
    threadId: string;
    mode: SubscriptionMode;
    title: string;
    boardSlug: string;
    lastPostedAt: string;
  }>;
}

/* ---------- 治理 ---------- */

export type ReportStatus = "open" | "accepted" | "rejected";

export interface ReportItem {
  id: string;
  reason: string;
  detail: string | null;
  status: ReportStatus;
  createdAt: string;
  handledAt: string | null;
  resolution: string | null;
  reporter: { handle: string; displayName: string };
  handler: { handle: string } | null;
  post: { id: string; floor: number } | null;
  thread: { id: string; number: number; title: string } | null;
}

export interface ReportsResponse {
  reports: ReportItem[];
  nextCursor: string | null;
}

export interface AuditItem {
  id: number;
  action: string;
  targetType: string;
  targetId: string;
  before: unknown;
  after: unknown;
  createdAt: string;
  actor: { handle: string } | null;
}

export interface AuditResponse {
  logs: AuditItem[];
  nextCursor: string | null;
}

/* ---------- 实时 ---------- */

/** SSE 的 post 事件负载。 */
export interface PostEventPayload {
  threadId: string;
  postId: string;
  floor: number;
  author: { handle: string; displayName: string; avatarUrl?: string | null };
}

/** SSE 的 presence 事件负载。 */
export interface PresencePayload {
  online: string[];
}

export interface PresenceResponse {
  online: string[];
}

/* ---------- 管理后台 ---------- */

export type UserRole = "member" | "veteran" | "moderator" | "admin";

export type AdminUserStatus = "active" | "suspended" | "deleted";

export interface AdminUserItem {
  id: string;
  /** 会员编号，注册顺序，从 1 开始。 */
  memberNo: number;
  handle: string;
  displayName: string;
  email: string | null;
  role: UserRole;
  status: AdminUserStatus;
  trustLevel: number;
  createdAt: string;
  lastSeenAt: string | null;
  threadCount: number;
  postCount: number;
}

export interface AdminUsersResponse {
  users: AdminUserItem[];
  total: number;
  offset: number;
  limit: number;
}

export interface AdminBoardItem {
  id: string;
  slug: string;
  name: string;
  summary: string | null;
  position: number;
  threadCount: number;
}

export interface AdminBoardsResponse {
  boards: AdminBoardItem[];
}

/** 板块版主：角色仍是 member，权限只在这个板块里。 */
export interface BoardModeratorUser {
  id: string;
  handle: string;
  displayName: string;
  role: UserRole;
}

export interface BoardModeratorsResponse {
  moderators: BoardModeratorUser[];
  candidates: BoardModeratorUser[];
}

export interface AdminTagItem {
  id: string;
  slug: string;
  name: string;
  usageCount: number;
}

export interface AdminTagsResponse {
  tags: AdminTagItem[];
}

/** 合并结果：移交了多少条主题，以及被留下的那个标签现在长什么样。 */
export interface TagMergeResponse {
  mergedThreads: number;
  target: AdminTagItem;
}

/** 改标题 / 标签的返回值。 */
/** POST /api/uploads 的返回体。 */
export interface UploadedImage {
  id: string;
  key: string;
  url: string;
  filename: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
  maxBytes: number;
}

export interface ThreadPatchResponse {
  id: string;
  title: string;
  tags: Array<{ slug: string; name: string }>;
}

/* ---------- 站点设置与后台权限 ---------- */

/** secret 与 string 的差别只在存法与回显：值加密落库，接口回 "" 加状态 */
export type SiteSettingType = "string" | "boolean" | "integer" | "enum" | "secret";
export type SiteSettingValue = string | boolean | number;

/** 敏感项在服务端的三种状态。broken = 有值但解不开（多半是换了密钥）。 */
export type SettingSecretState = "unset" | "set" | "broken";

/** 后台分组。分组名由服务端下发，前端不许另写一份。 */
export type SiteSettingCategoryKey =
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

/** 一项设置的元信息。表单按它渲染，校验规则也只有服务端一份。 */
export interface SiteSettingDefinition {
  key: string;
  label: string;
  type: SiteSettingType;
  default: SiteSettingValue;
  category: SiteSettingCategoryKey;
  description?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  allowEmpty?: boolean;
  options?: string[];
  optionLabels?: Record<string, string>;
  /** 改完要重启后端才生效（第三方登录的凭据就是这一类）。 */
  requiresRestart?: boolean;
  /** 由专门编辑器维护、不进通用表单的项。 */
  hidden?: boolean;
  /** 只在另一项取到指定值时显示（邮件通道选 SMTP 才露 SMTP 参数）。 */
  visibleWhen?: { key: string; equals: string };
}

export interface SiteSettingCategory {
  key: string;
  label: string;
}

export interface SiteSettingsResponse {
  /** 敏感项的键在这里恒为 ""，真实值只存在于服务端。 */
  settings: Record<string, SiteSettingValue>;
  catalog: SiteSettingDefinition[];
  categories: SiteSettingCategory[];
  /** 敏感项的当前状态，表单据此显示「已配置 / 未配置 / 需要重填」。 */
  secrets: Record<string, SettingSecretState>;
  /** 上次保存后需要重启才生效的键。 */
  restartRequired: string[];
  /** 第三方登录的回调地址，照抄进 OAuth 应用的后台。 */
  oauthCallbackUrls: Record<string, string>;
}

/** GET /api/admin/settings/export 的文件结构。 */
export interface SettingsExport {
  format: "tiez-settings";
  version: 1;
  exportedAt: string;
  settings: Record<string, SiteSettingValue>;
  secrets: Record<string, SettingSecretState>;
}

/** POST /api/admin/settings/import 的结果：导入成功的键与被跳过的敏感项。 */
export interface SettingsImportResult extends SiteSettingsResponse {
  imported: string[];
  skippedSecrets: string[];
}

/** 注册方式三态。「仅邀请」在 M8 接上邀请码之前只是挡回注册。 */
export type RegistrationMode = "open" | "invitation" | "closed";

/** GET /api/public/config：不登录也能拿到的、页面渲染要用的那几项。 */
export interface PublicConfig {
  siteTitle: string;
  siteDescription: string;
  siteUrl: string;
  siteKeywords: string;
  logoUrl: string;
  faviconUrl: string;
  /** 服务端已清洗过的 HTML，可以直接插入页面。 */
  footerHtml: string;
  /** 页脚分栏（JSON 字符串），前端解析后渲染。 */
  footerColumns: string;
  /** 页脚社交图标链接（JSON 字符串）。 */
  footerSocial: string;
  /** 页脚显示范围：所有页面 / 只在首页 / 关闭。 */
  footerScope: "all" | "home" | "off";
  /** 版权署名；留空时前端用 siteTitle。 */
  footerCopyright: string;
  /** 首页要不要显示右侧栏；false 时主列表铺满整宽。 */
  railVisible: boolean;
  /** 顶栏左侧的可定制导航菜单（JSON 字符串），前端解析后渲染。 */
  navMenu: string;
  registrationMode: RegistrationMode;
  registrationEnabled: boolean;
  /** 普通用户能否自己改用户名，个人设置页据此决定显示不显示那一栏。 */
  handleChangeEnabled: boolean;
  /** 关闭后只允许上传站内图片，外链输入框不出现。 */
  avatarAllowExternal: boolean;
  /** 头像上传的体积上限，KB。 */
  avatarMaxSizeKb: number;
  /** 头像允许的格式枚举，与后端的 user.avatarFormats 一致。 */
  avatarFormats: string;
  /** 邮件找回密码是否可用：没配 MAIL_URL 时服务端会把它算成 false。 */
  passwordResetEnabled: boolean;
  /** 是否要求邮箱验证：没配 MAIL_URL 时恒 false，否则等于把所有人关在门外。 */
  emailVerificationRequired: boolean;
  /** 已配置的第三方登录提供方；空数组时登录页不出现那一组按钮。 */
  oauthProviders: OAuthProviderInfo[];
  /** 积分系统总开关。关闭时钱包入口、签到、打赏都不出现。 */
  currencyEnabled: boolean;
  /** 默认货币代号，后台手动发分与自动加分都用它。 */
  currencyDefaultCode: string;
  checkInEnabled: boolean;
  /** 签到基础奖励与连续加成，用于在页面上预告「今天能拿多少」。 */
  checkInBase: number;
  checkInStreakBonus: number;
  rewardEnabled: boolean;
  rewardMin: number;
  rewardMax: number;
}

/* ---------- 积分 ---------- */

export interface CurrencyInfo {
  code: string;
  name: string;
  symbol: string | null;
}

export interface CurrencyBalance {
  currencyCode: string;
  name: string;
  symbol: string | null;
  balance: number;
  totalEarned: number;
  totalSpent: number;
}

/** GET /api/currency/wallet。未登录时 balances 为空、checkIn.enabled 为 false。 */
export interface CurrencyWallet {
  currencyEnabled: boolean;
  currencies: CurrencyInfo[];
  balances: CurrencyBalance[];
  checkIn: {
    enabled: boolean;
    todayDone: boolean;
    streak: number;
    totalDays: number;
    nextAmount: number;
    base: number;
    streakBonus: number;
  };
}

export interface CurrencyTransaction {
  id: string;
  handle: string;
  displayName: string;
  currencyCode: string;
  /** 正数入账、负数支出，直接照原样显示符号。 */
  amount: number;
  balanceAfter: number;
  type: string;
  description: string | null;
  createdAt: string;
}

export interface CurrencyTransactionsResponse {
  transactions: CurrencyTransaction[];
  total: number;
}

export interface CheckInResult {
  amount: number;
  streak: number;
  balance: number;
  currencyCode: string;
}

export interface PostReward {
  id: string;
  amount: number;
  currencyCode: string;
  message: string | null;
  fromHandle: string;
  createdAt: string;
}

export interface PostRewardsResponse {
  rewards: PostReward[];
}

export interface RewardResult {
  amount: number;
  currencyCode: string;
  balance: number;
  toHandle: string;
}

export interface LevelTier {
  level: number;
  name: string;
  minEarned: number;
  color: string;
}

export interface LevelInfo {
  level: number;
  name: string;
  color: string;
  minEarned: number;
  nextMinEarned: number | null;
  /** 距离下一档还差多少；满级时为 0。 */
  remaining: number;
  tiers: LevelTier[];
}

export interface CurrencyLevelResponse {
  level: LevelInfo | null;
}

/** 信任等级的条件类型，与后端 TRUST_CONDITION_TYPES 一一对应。 */
export type TrustConditionType =
  | "post_count"
  | "thread_count"
  | "received_likes"
  | "account_age_days"
  | "read_thread_count"
  | "read_minutes"
  | "trust_level";

export interface TrustCondition {
  type: TrustConditionType;
  value: number;
}

/** 组内 AND、组间 OR：任一组成立即达成该等级。 */
export interface TrustRuleGroup {
  conditions: TrustCondition[];
}

export interface TrustLevelLimits {
  postIntervalMinutes: number;
  dailyThreadLimit: number;
  maxExternalLinks: number;
  maxImagesPerPost: number;
  dailyLikeLimit: number;
  dmMode: "reply_only" | "all";
  canJoinLottery: boolean;
  canCreateLottery: boolean;
  maxReadGateLevel: number;
}

export interface TrustRuleItem {
  level: number;
  name: string;
  description?: string;
  minPoints?: number;
  limits?: TrustLevelLimits;
  groups: TrustRuleGroup[];
  /** 已经到过这一级的人数。 */
  reached: number;
}

/** 后台表单用的条件元数据：单位与取值范围都从后端来，前端不另存一份。 */
export interface TrustConditionMeta {
  type: TrustConditionType;
  label: string;
  unit: string;
  min: number;
  max: number;
}

export interface AdminTrustRulesResponse {
  conditionTypes: TrustConditionMeta[];
  rules: TrustRuleItem[];
}

export interface TrustProgressCondition {
  type: TrustConditionType;
  label: string;
  required: number;
  current: number;
  met: boolean;
}

export interface TrustProgressRule {
  level: number;
  name: string;
  met: boolean;
  groups: Array<{ conditions: TrustProgressCondition[] }>;
}

export interface TrustProgress {
  level: number;
  stats: {
    postCount: number;
    threadCount: number;
    receivedLikes: number;
    accountAgeDays: number;
    readThreadCount: number;
    readSeconds: number;
  };
  rules: TrustProgressRule[];
  next: { level: number; name: string } | null;
}

export interface TrustProgressResponse {
  progress: TrustProgress | null;
}

export interface AdminPrivilegeDefinition {
  key: string;
  label: string;
}

export interface PrivilegeUserItem {
  id: string;
  handle: string;
  displayName: string;
  role: UserRole;
  grants: string[];
}

export interface PrivilegesResponse {
  privileges: AdminPrivilegeDefinition[];
  users: PrivilegeUserItem[];
  /** 当前管理员自己的 id：前端据此标出「你自己」。 */
  selfId: string;
}

/* ---------- 度量 ---------- */

export interface HealthBreakdown {
  base: number;
  silencePenalty: number;
  firstReplyPenalty: number;
  replyBonus: number;
  solveBonus: number;
}

export interface HealthResult {
  score: number;
  verdict: string;
  breakdown: HealthBreakdown;
}

export interface MetricsOverview {
  range: "7d" | "30d" | "90d";
  days: number;
  hasData: boolean;
  totals: {
    newThreads: number;
    newPosts: number;
    activeUserDays: number;
    repliedThreads: number;
    solvedThreads: number;
    medianFirstReplyMinutes: number | null;
  };
  rates: {
    replyRate: number | null;
    solveRate: number | null;
    silentRate: number | null;
  };
  health: HealthResult;
  previous: { newThreads: number; newPosts: number; activeUserDays: number } | null;
}

export type SeriesMetric =
  | "newThreads"
  | "newPosts"
  | "activeUsers"
  | "repliedThreads"
  | "solvedThreads";

export interface MetricsSeries {
  metric: SeriesMetric;
  range: "7d" | "30d" | "90d";
  points: Array<{ day: string; value: number; delta: number | null }>;
}


/* ---------- 成员 ---------- */

export interface PublicProfile {
  /** 会员编号，注册顺序，从 1 开始。 */
  memberNo: number;
  handle: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
  role: string;
  trustLevel: number;
  createdAt: string;
  lastSeenAt: string | null;
  stats: {
    threads: number;
    posts: number;
    receivedLikes: number;
    followers: number;
    following: number;
  };
  /** 当前登录者是否已关注；未登录或看自己时为 null。 */
  viewerFollows: boolean | null;
}

export interface FollowUser {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  followedAt: string;
}

export interface FollowListResponse {
  users: FollowUser[];
}

export interface ProfileThreadsResponse {
  threads: ProfileThread[];
}

export interface ProfilePostsResponse {
  posts: ProfilePost[];
}

export interface MetricsBoards {
  boards: Array<{
    slug: string;
    name: string;
    newThreads: number;
    repliedThreads: number;
    replyRate: number | null;
    silentRate: number | null;
  }>;
}

/* ---------- 登录设备 ---------- */

export interface SessionDevice {
  id: string;
  /** 是不是当前这条请求带着的那个会话。 */
  current: boolean;
  createdAt: string;
  expiresAt: string;
  userAgent: string | null;
  ipAddress: string | null;
}

export interface SessionsResponse {
  sessions: SessionDevice[];
}

/** 管理员重置密码的结果：临时密码只在这里出现一次。 */
export interface AdminPasswordResetResponse {
  handle: string;
  password: string;
  revokedSessions: number;
}

/* ---------- 邀请码 ---------- */

export type InvitationStatus = "active" | "revoked" | "expired" | "used_up";

export interface InvitationItem {
  id: string;
  code: string;
  note: string | null;
  createdByHandle: string | null;
  createdAt: string;
  /** 0 表示不限次数。 */
  maxUses: number;
  usedCount: number;
  /** 剩余可用次数；不限次数时为 null。 */
  remaining: number | null;
  expiresAt: string | null;
  revokedAt: string | null;
  status: InvitationStatus;
}

export interface InvitationsResponse {
  invitations: InvitationItem[];
}

export interface CreateInvitationInput {
  note?: string;
  maxUses?: number;
  expiresInDays?: number | null;
}

/* ---------- 审计日志 ---------- */

export interface AuditOverview {
  total: number;
  purgeable: number;
  oldest: string | null;
  retentionDays: number;
  cutoff: string;
}

/* ---------- 权限组 ---------- */

export interface GroupPermissionDefinition {
  key: string;
  label: string;
  description: string;
  category: "基础" | "站内" | "后台";
}

export interface AdminGroupItem {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  permissions: string[];
  /** 内置组 = 四个角色各自那一行：不能删、标识不能改。 */
  isBuiltin: boolean;
  /** 绑定的角色档位；null = 自定义组。 */
  role: UserRole | null;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminGroupsResponse {
  groups: AdminGroupItem[];
  permissions: GroupPermissionDefinition[];
}

export interface GroupMemberItem {
  id: string;
  handle: string;
  displayName: string;
  role: UserRole;
}

export interface GroupMembersResponse {
  group: AdminGroupItem;
  members: GroupMemberItem[];
}

/* ---------- 私信与屏蔽 ---------- */

export interface MessagePeer {
  handle: string;
  displayName: string;
}

export interface ConversationItem {
  peer: MessagePeer;
  lastMessage: { body: string; createdAt: string; mine: boolean };
  unread: number;
}

export interface ConversationsResponse {
  conversations: ConversationItem[];
}

export interface MessageItem {
  id: string;
  body: string;
  mine: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface ConversationResponse {
  peer: MessagePeer;
  messages: MessageItem[];
  /** 任一方屏蔽了对方时为 false；历史仍可读。 */
  canSend: boolean;
}

export interface BlockedUserItem {
  id: string;
  handle: string;
  displayName: string;
  createdAt: string;
}

export interface BlocksResponse {
  blocks: BlockedUserItem[];
}

export interface UnreadMessagesResponse {
  unread: number;
}

/** 站点总量。公开端点，不含任何个人数据。 */
export interface SiteStats {
  threads: number;
  posts: number;
  members: number;
}

/** 首页右栏的热门标签。threadCount 是现算的，不是 tags.usage_count。 */
export interface PopularTag {
  slug: string;
  name: string;
  threadCount: number;
}

export interface PopularTagsResponse {
  tags: PopularTag[];
}

/** 标签页的标题数据。threadCount 与热门标签一样是现算的。 */
export interface TagInfo extends PopularTag {}

export interface TagInfoResponse {
  tag: TagInfo;
}

/** 首页右栏的活跃成员。活跃 = 近 30 天发出的可见楼层数，不是「打开过页面」。 */
export interface ActiveMember {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  postCount: number;
}

export interface ActiveMembersResponse {
  members: ActiveMember[];
}
