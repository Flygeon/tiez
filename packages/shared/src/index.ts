/**
 * 前后端共用的接口类型。后端路由用 `satisfies` 对照它，前端直接引用；
 * 改了一边另一边编译不过，接口形状不会再悄悄漂移。
 * 只放 type：两边都用 `import type`，运行时不产生依赖。不能放值——
 * Node 的类型剥离不处理 node_modules 里的 .ts，后端运行时 import 值会直接报错。
 */

/* ---------- 主题列表 ---------- */

export type ThreadKind = "discussion" | "question" | "announcement" | "poll" | "lottery";

export interface ThreadAuthor {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface ThreadTag {
  slug: string;
  name: string;
}

export interface ThreadListItem {
  id: string;
  number: number;
  title: string;
  /** 主题状态。「锁定」时页面要显示提示，维护者菜单的文案也随之变化。 */
  status: "open" | "locked" | "archived";
  kind: ThreadKind;
  isPinned: boolean;
  isFeatured: boolean;
  isSolved: boolean;
  /** 被采纳楼层的 id；未解决时为 null。 */
  solvedPostId: string | null;
  postCount: number;
  viewCount: number;
  /** ISO 8601 UTC */
  lastPostedAt: string;
  /** ISO 8601 UTC */
  createdAt: string;
  board: { slug: string; name: string };
  author: ThreadAuthor;
  tags: ThreadTag[];
  /** 最后一条可见回复的作者显示名；没有回复时为 null。 */
  lastPosterName: string | null;
  /** 已分配的最大楼层号，与 readFloor 比较得出新回复数 */
  maxFloor: number;
  /** 积分高亮卡生效中 */
  highlighted: boolean;
  /** 当前登录者读到的楼层；未登录或没读过为 null */
  readFloor: number | null;
}

/** 不分页的主题挑选：热门、相关主题 */
export interface ThreadPickResponse {
  threads: ThreadListItem[];
}

/* ---------- 社区玩法 ---------- */

export interface ActivityItem {
  type: "thread" | "reply" | "achievement";
  id: string;
  createdAt: string;
  actor: { handle: string; displayName: string; avatarUrl: string | null };
  thread: { number: number; title: string } | null;
  floor: number | null;
  excerpt: string | null;
  achievement: { title: string } | null;
}

export interface ActivityResponse {
  items: ActivityItem[];
  nextBefore: string | null;
}

export interface LeaderboardEntry {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  value: number;
}

export type LeaderboardRange = "week" | "month" | "all";

export interface LeaderboardResponse {
  range: LeaderboardRange;
  posts: LeaderboardEntry[];
  likes: LeaderboardEntry[];
}

/**
 * 商品效果：
 * - thread_highlight：给自己的主题挂高亮 N 天
 * - redemption_code：买下后发一枚兑换码，外部兑换站凭接口密钥核销
 * - invitation_code：买下后得到一枚一次性邀请码
 */
export type ShopEffect = "thread_highlight" | "redemption_code" | "invitation_code";

export interface ShopItem {
  id: string;
  slug: string;
  title: string;
  description: string;
  price: number;
  currencyCode: string | null;
  effect: ShopEffect;
  durationDays: number;
  codePrefix: string;
  isActive: boolean;
  sortOrder: number;
}

export interface ShopResponse {
  currency: { code: string; name: string; symbol: string | null };
  items: ShopItem[];
}

export interface ShopPurchaseInput {
  itemId: string;
  /** 只对作用在主题上的效果需要 */
  threadId?: string;
}

export interface ShopPurchaseResponse {
  balance: number;
  effect: ShopEffect;
  /** thread_highlight 的新到期时间 */
  highlightUntil: string | null;
  /** redemption_code / invitation_code 生成的码 */
  code: string | null;
}

/** 我买到的码：兑换码与邀请码放在一起，按时间倒序 */
export interface ShopCodeItem {
  id: string;
  code: string;
  status: "issued" | "redeemed" | "revoked";
  itemTitle: string;
  effect: ShopEffect;
  createdAt: string;
  redeemedAt: string | null;
}

export interface FollowTopicsResponse {
  boards: Array<{ slug: string; name: string }>;
  tags: Array<{ slug: string; name: string }>;
}

/** 可按类型关闭的通知；管理类通知不在其中 */
export type NotifyPrefKind =
  | "reply"
  | "mention"
  | "thread_post"
  | "badge"
  | "reward"
  | "follow"
  | "watched";

export interface NotifyPrefsResponse {
  prefs: Partial<Record<NotifyPrefKind, boolean>>;
}

export interface PushKeyResponse {
  publicKey: string | null;
}

/* ---------- 成员主页 ---------- */

export interface ProfileThread {
  id: string;
  number: number;
  title: string;
  postCount: number;
  viewCount: number;
  isSolved: boolean;
  createdAt: string;
  lastPostedAt: string;
  board: { slug: string; name: string };
}

export interface ProfilePost {
  id: string;
  floor: number;
  excerpt: string;
  createdAt: string;
  thread: { number: number; title: string };
}

export interface PublicProfile {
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
