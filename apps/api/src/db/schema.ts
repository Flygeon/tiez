import { relations, sql, type SQL } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  index,
  jsonb,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/** tsvector 无内置列类型；该列只读，值由生成列表达式算出 */
const tsvector = customType<{ data: string; driverData: string }>({
  dataType: () => "tsvector",
});

/** 表按里程碑逐个落地（M0 用户/会话 … M15 头衔与权限组），未被真实查询验证的表只是猜测 */

export const userRole = pgEnum("user_role", ["member", "veteran", "moderator", "admin"]);
export const userStatus = pgEnum("user_status", ["active", "suspended", "deleted"]);
export const threadStatus = pgEnum("thread_status", ["open", "locked", "archived"]);

/** 提问帖才可采纳答案，公告仅维护者可发，投票票数现算不存计数器，抽奖帖由发帖人开奖 */
export const threadKind = pgEnum("thread_kind", ["discussion", "question", "announcement", "poll", "lottery"]);

/** 投票结果可见范围：public 即时可见、after_vote 投后可见、author_only 仅发帖人可见 */
export const pollVisibility = pgEnum("poll_visibility", ["public", "after_vote", "author_only"]);
export const postState = pgEnum("post_state", ["visible", "hidden", "deleted"]);
export const reportStatus = pgEnum("report_status", ["open", "accepted", "rejected"]);
export const notifyKind = pgEnum("notify_kind", [
  "reply",
  "mention",
  "thread_post",
  "badge",
  "moderation",
  "reward",
  "follow",
  /** 关注的成员、版块或标签有新主题 */
  "watched",
]);
export const subMode = pgEnum("sub_mode", ["watching", "tracking", "normal", "muted"]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 对外唯一稳定可读的账号标识，注册顺序从 1 起，发出后不回收 */
    memberNo: integer("member_no").generatedByDefaultAsIdentity().notNull(),
    handle: varchar("handle", { length: 32 }).notNull(),
    /** 可空：管理员建号时没有邮箱，等本人登录后自己绑。 */
    email: varchar("email", { length: 254 }),
    displayName: varchar("display_name", { length: 64 }).notNull(),
    /** argon2id 哈希，永不存明文也不返回客户端；可空表示从未设过密码 */
    passwordHash: text("password_hash"),
    avatarUrl: text("avatar_url"),
    bio: text("bio"),
    role: userRole("role").notNull().default("member"),
    status: userStatus("status").notNull().default("active"),
    /** 信任等级 0–3，解锁条件见 spec.md 2.2。 */
    trustLevel: integer("trust_level").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    /** 邮箱验证时间，null = 未验证；未配邮件通道时注册直接填充 */
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    /** 是否接收站外邮件提醒（被回复 / 收到私信）。默认关闭避免打扰。 */
    emailNotify: boolean("email_notify").notNull().default(false),
    /** 按通知类型关闭：{ kind: false } 表示不收该类站内通知；缺省即开启 */
    notifyPrefs: jsonb("notify_prefs").$type<Record<string, boolean>>().notNull().default({}),
  },
  (table) => [
    // handle 与 email 都按小写唯一，否则会出现视觉上完全一样的两个账号
    uniqueIndex("users_handle_lower_idx").on(sql`lower(${table.handle})`),
    uniqueIndex("users_email_lower_idx").on(sql`lower(${table.email})`),
    /** 编号天然唯一，索引同时也让「按号找人」是一次索引查找。 */
    uniqueIndex("users_member_no_idx").on(table.memberNo),
    index("users_trust_level_idx").on(table.trustLevel),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    /** cookie 里放的就是这个 id。用随机字节，不是自增序列——自增可被枚举。 */
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** 绝对过期，创建时算好且不滑动续期——续期会让被偷的会话永远有效 */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** 记下来是为了让用户能在设置页看到「哪些设备登录过」，也便于强制下线。 */
    userAgent: text("user_agent"),
    ipAddress: varchar("ip_address", { length: 45 }),
    /** 轮换前的旧 id，用于识别被盗 cookie 的重放。 */
    rotatedFrom: text("rotated_from"),
  },
  (table) => [
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_expires_at_idx").on(table.expiresAt),
  ],
);

export const boards = pgTable(
  "boards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 小写唯一：/b/backend 与 /b/Backend 必须是同一个板块。 */
    slug: varchar("slug", { length: 32 }).notNull(),
    name: varchar("name", { length: 64 }).notNull(),
    summary: text("summary"),
    /** 侧栏与板块列表的展示顺序，小在前。 */
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("boards_slug_lower_idx").on(sql`lower(${table.slug})`),
    index("boards_position_idx").on(table.position),
  ],
);

/** 板块版主：只给单板块维护权，且是加法表——role 已够的人不需要这一行 */
export const boardModerators = pgTable(
  "board_moderators",
  {
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 谁加的。人走了留空，不连带删掉这条授权本身。 */
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.boardId, table.userId] }),
    index("board_moderators_user_idx").on(table.userId),
  ],
);

export const threads = pgTable(
  "threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: serial("number").notNull().unique(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "restrict" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    title: varchar("title", { length: 200 }).notNull(),
    status: threadStatus("status").notNull().default("open"),
    /** 帖子类型。默认讨论帖，老数据由迁移统一补成 discussion。 */
    kind: threadKind("kind").notNull().default("discussion"),
    /** 只对投票帖有意义；其它类型恒为 public，不参与展示。 */
    pollVisibility: pollVisibility("poll_visibility").notNull().default("public"),
    /** 阅读门槛：需要达到该信任等级才能阅读正文，0 = 无限制。 */
    minTrustLevel: integer("min_trust_level").notNull().default(0),
    /** 抽奖帖专用字段 */
    lotteryPrize: varchar("lottery_prize", { length: 120 }),
    lotteryWinnerCount: integer("lottery_winner_count").notNull().default(1),
    lotteryWinners: jsonb("lottery_winners"),
    lotteryDrawnAt: timestamp("lottery_drawn_at", { withTimezone: true }),
    /** 置顶/精华/已解决是三个独立布尔位，不并进 thread_status 枚举 */
    isPinned: boolean("is_pinned").notNull().default(false),
    isFeatured: boolean("is_featured").notNull().default(false),
    /** 非空即「已解决」。指向被采纳的那一层，删除楼层后置回 null 由 service 负责。 */
    solvedPostId: uuid("solved_post_id").references((): AnyPgColumn => posts.id, {
      onDelete: "set null",
    }),
    /** 楼层号分配用，只增不减。删楼后编号不重排，所以不能拿 post_count 代替。 */
    postSeq: integer("post_seq").notNull().default(0),
    /** 可见回复数。与 post_seq 分开：删楼只减 post_count，不动 post_seq。 */
    postCount: integer("post_count").notNull().default(0),
    viewCount: integer("view_count").notNull().default(0),
    /** 积分商店「高亮卡」：此刻之前列表里高亮显示，null 或已过期即普通 */
    highlightUntil: timestamp("highlight_until", { withTimezone: true }),
    lastPostedAt: timestamp("last_posted_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** 软删除时刻，null = 正常；与 status='archived' 不同，删后各列表与检索都过滤 */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** jieba 切好的标题词，空格分隔。tsvector 的内置解析器不切中文。 */
    titleTokens: text("title_tokens").notNull().default(""),
    /** jieba 切好的首楼正文词。 */
    bodyTokens: text("body_tokens").notNull().default(""),
    /** 由上面两列生成、不可手写；'simple' 因分词已在 Node 侧完成，'english' 会丢中文词 */
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('simple', coalesce(${threads.titleTokens}, '')), 'A') || setweight(to_tsvector('simple', coalesce(${threads.bodyTokens}, '')), 'B')`,
    ),
  },
  (table) => [
    index("threads_board_recent_idx").on(table.boardId, table.lastPostedAt),
    // 首页「最新回复 / 最新发布」：与 listThreads 的 ORDER BY 同列同向，只收未删除的主题
    index("threads_home_recent_idx")
      .on(table.isPinned.desc(), table.lastPostedAt.desc(), table.id.desc())
      .where(sql`${table.deletedAt} is null`),
    index("threads_home_newest_idx")
      .on(table.isPinned.desc(), table.createdAt.desc(), table.id.desc())
      .where(sql`${table.deletedAt} is null`),
    index("threads_author_idx").on(table.authorId),
    index("threads_featured_idx").on(table.isFeatured),
    // 没有这个索引，检索会退化成对全表逐行算 tsvector 再匹配。
    index("threads_search_idx").using("gin", table.searchVector),
    // 标题模糊匹配（错别字、少字），tsquery 命中不足时补位。
    index("threads_title_trgm_idx").using("gin", sql`${table.title} gin_trgm_ops`),
  ],
);

export const posts = pgTable(
  "posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /** 在所属主题内的楼层号，从 1 开始。 */
    floor: integer("floor").notNull(),
    /** 楼中楼：被回复的那一层。 */
    replyToId: uuid("reply_to_id").references((): AnyPgColumn => posts.id, {
      onDelete: "set null",
    }),
    /** 引用块：被引用的那一层。与 replyToId 是两个概念，可以同时存在。 */
    quotePostId: uuid("quote_post_id").references((): AnyPgColumn => posts.id, {
      onDelete: "set null",
    }),
    /** 用户提交的原始 Markdown，编辑时回填。 */
    bodyMd: text("body_md").notNull(),
    /** 服务端 sanitize 之后的 HTML，前端只渲染这个。 */
    bodyHtml: text("body_html").notNull(),
    /** 纯文本，检索与摘要用。 */
    bodyText: text("body_text").notNull(),
    state: postState("state").notNull().default("visible"),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    editCount: integer("edit_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // 唯一约束自带 (thread_id, floor) 索引，按楼层翻页与取末楼都走它；0038 删掉了同列的重复普通索引
    unique("posts_thread_floor_unq").on(table.threadId, table.floor),
    index("posts_author_recent_idx").on(table.authorId, table.createdAt),
    // 热门榜与排行榜按时间窗口聚合回复
    index("posts_created_idx").on(table.createdAt),
  ],
);

export const tags = pgTable(
  "tags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 32 }).notNull(),
    name: varchar("name", { length: 32 }).notNull(),
    usageCount: integer("usage_count").notNull().default(0),
  },
  (table) => [
    uniqueIndex("tags_slug_lower_idx").on(sql`lower(${table.slug})`),
    index("tags_usage_idx").on(table.usageCount),
  ],
);

export const threadTags = pgTable(
  "thread_tags",
  {
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [
    unique("thread_tags_pk").on(table.threadId, table.tagId),
    index("thread_tags_tag_idx").on(table.tagId),
  ],
);

/** 点赞以 (post_id, user_id) 为主键由数据库保证一人一次，计数读取时 count(*) */
/** 投票选项只存标签与顺序，票数读取时 count，不存计数器列 */
export const pollOptions = pgTable(
  "poll_options",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 60 }).notNull(),
    /** 展示顺序，与创建时提交的顺序一致。 */
    position: integer("position").notNull().default(0),
  },
  (table) => [index("poll_options_thread_idx").on(table.threadId)],
);

/** 一人一票：(thread_id, user_id) 唯一，改票即 upsert 换 option_id */
export const pollVotes = pgTable(
  "poll_votes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    optionId: uuid("option_id")
      .notNull()
      .references(() => pollOptions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("poll_votes_thread_user_idx").on(table.threadId, table.userId)],
);

export const reactions = pgTable(
  "reactions",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.postId, table.userId] }),
    // 「我赞过哪些楼层」要按用户查，索引方向与主键相反。
    index("reactions_user_idx").on(table.userId),
  ],
);

/** 订阅四档（muted/normal/tracking/watching，语义见 spec 2.2），主键 (user_id, thread_id) 保证一人一主题一条 */
export const subscriptions = pgTable(
  "subscriptions",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    mode: subMode("mode").notNull().default("normal"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.threadId] }),
    // 「谁订阅了这个主题」——发新楼层时要按主题反查订阅者。
    index("subscriptions_thread_idx").on(table.threadId),
  ],
);

/** 不存文案，只存谁对哪层做了什么，文案前端按视角拼；read_at 为 null 即未读 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 收件人。 */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 触发者。账号被删后置 null，通知本身保留。 */
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    kind: notifyKind("kind").notNull(),
    threadId: uuid("thread_id").references(() => threads.id, { onDelete: "cascade" }),
    postId: uuid("post_id").references(() => posts.id, { onDelete: "cascade" }),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // 收件箱：未读在前、新的在前。这个索引顺序就是列表的排序顺序。
    index("notifications_inbox_idx").on(table.userId, table.readAt, table.createdAt),
    // 侧栏角标只要一个 count，走部分索引比全表快得多。
    index("notifications_unread_idx")
      .on(table.userId)
      .where(sql`${table.readAt} is null`),
  ],
);

/** 一对一私信，不建会话表——会话最后一条可从消息取；正文限 2000 字 */
export const directMessages = pgTable(
  "direct_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    senderId: uuid("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    recipientId: uuid("recipient_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: varchar("body", { length: 2000 }).notNull(),
    /** null = 对方还没读。时间戳而不是布尔，理由同 notifications。 */
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("direct_messages_inbox_idx").on(table.recipientId, table.createdAt),
    index("direct_messages_outbox_idx").on(table.senderId, table.createdAt),
  ],
);

/** 屏蔽双向生效：双方互发不出私信，但不隐藏历史与公开帖子 */
export const userBlocks = pgTable(
  "user_blocks",
  {
    blockerId: uuid("blocker_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockedId: uuid("blocked_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.blockerId, table.blockedId] }),
    // 「谁屏蔽了我」要能反查：发信前要判定这个方向。
    index("user_blocks_blocked_idx").on(table.blockedId),
  ],
);
export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
  threads: many(threads),
  posts: many(posts),
  subscriptions: many(subscriptions),
  notifications: many(notifications),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const boardsRelations = relations(boards, ({ many }) => ({
  threads: many(threads),
}));

export const threadsRelations = relations(threads, ({ one, many }) => ({
  board: one(boards, { fields: [threads.boardId], references: [boards.id] }),
  author: one(users, { fields: [threads.authorId], references: [users.id] }),
  posts: many(posts),
  threadTags: many(threadTags),
}));

export const postsRelations = relations(posts, ({ one }) => ({
  thread: one(threads, { fields: [posts.threadId], references: [threads.id] }),
  author: one(users, { fields: [posts.authorId], references: [users.id] }),
}));

export const reactionsRelations = relations(reactions, ({ one }) => ({
  post: one(posts, { fields: [reactions.postId], references: [posts.id] }),
  user: one(users, { fields: [reactions.userId], references: [users.id] }),
}));

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  user: one(users, { fields: [subscriptions.userId], references: [users.id] }),
  thread: one(threads, { fields: [subscriptions.threadId], references: [threads.id] }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, { fields: [notifications.userId], references: [users.id] }),
  actor: one(users, { fields: [notifications.actorId], references: [users.id] }),
  thread: one(threads, { fields: [notifications.threadId], references: [threads.id] }),
  post: one(posts, { fields: [notifications.postId], references: [posts.id] }),
}));

export const tagsRelations = relations(tags, ({ many }) => ({
  threadTags: many(threadTags),
}));

export const threadTagsRelations = relations(threadTags, ({ one }) => ({
  thread: one(threads, { fields: [threadTags.threadId], references: [threads.id] }),
  tag: one(tags, { fields: [threadTags.tagId], references: [tags.id] }),
}));

/** 从数据库行推导出的应用层类型，避免各处重复写一遍形状。 */
export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type SessionRow = typeof sessions.$inferSelect;
export type NewSessionRow = typeof sessions.$inferInsert;
export type BoardRow = typeof boards.$inferSelect;
export type NewBoardRow = typeof boards.$inferInsert;
export type ThreadRow = typeof threads.$inferSelect;
export type NewThreadRow = typeof threads.$inferInsert;
export type PostRow = typeof posts.$inferSelect;
export type NewPostRow = typeof posts.$inferInsert;
export type TagRow = typeof tags.$inferSelect;
export type NewTagRow = typeof tags.$inferInsert;
export type ReactionRow = typeof reactions.$inferSelect;
export type NewReactionRow = typeof reactions.$inferInsert;
/** 举报目标 post/thread 可空但至少有一个，由 CHECK 保证；不建 target_id + type 泛化结构 */
export const reports = pgTable(
  "reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reporterId: uuid("reporter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    postId: uuid("post_id").references(() => posts.id, { onDelete: "set null" }),
    threadId: uuid("thread_id").references(() => threads.id, { onDelete: "set null" }),
    reason: varchar("reason", { length: 64 }).notNull(),
    detail: text("detail"),
    status: reportStatus("status").notNull().default("open"),
    handledBy: uuid("handled_by").references(() => users.id, { onDelete: "set null" }),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    /** 回告举报人的那一句。 */
    resolution: text("resolution"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("reports_queue_idx").on(table.status, table.createdAt),
    /** 同一人对同一目标只能有一条 open 举报；三列必须 coalesce，NULL 在唯一索引里互不相等 */
    uniqueIndex("reports_open_unique_idx")
      .on(
        table.reporterId,
        sql`coalesce(${table.postId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
        sql`coalesce(${table.threadId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      )
      .where(sql`${table.status} = 'open'`),
  ],
);

/** 只插入，更新/删除由数据库触发器 audit_logs_immutable 拒绝；actor_id 不 cascade */
export const auditLogs = pgTable(
  "audit_logs",
  {
    // bigserial 而不是 uuid：审计日志按时间顺序读，自增主键天然有序且更省空间。
    id: bigserial("id", { mode: "number" }).primaryKey(),
    /** onDelete 必须 restrict：SET NULL 走 UPDATE，会被审计表的禁止更新触发器挡下 */
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "restrict" }),
    /** 'post.hide' / 'user.suspend' / 'report.resolve' … */
    action: varchar("action", { length: 64 }).notNull(),
    targetType: varchar("target_type", { length: 32 }).notNull(),
    targetId: uuid("target_id").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    ip: varchar("ip", { length: 45 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("audit_logs_recent_idx").on(table.createdAt)],
);

export type SubscriptionRow = typeof subscriptions.$inferSelect;
export type NewSubscriptionRow = typeof subscriptions.$inferInsert;
export type NotificationRow = typeof notifications.$inferSelect;
export type NewNotificationRow = typeof notifications.$inferInsert;
export type ReportRow = typeof reports.$inferSelect;
export type NewReportRow = typeof reports.$inferInsert;
export type AuditLogRow = typeof auditLogs.$inferSelect;
export type NewAuditLogRow = typeof auditLogs.$inferInsert;
/** 每日指标快照用 upsert 幂等写入，可原地重跑；不建物化视图 */
/** 每次编辑写一条修订，使「已编辑 N 次」可追溯 */
export const postRevisions = pgTable(
  "post_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    editorId: uuid("editor_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    bodyMd: text("body_md").notNull(),
    bodyHtml: text("body_html").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("post_revisions_post_idx").on(table.postId, table.createdAt)],
);

export const metricsDaily = pgTable("metrics_daily", {
  day: date("day").primaryKey(),
  newThreads: integer("new_threads").notNull().default(0),
  newPosts: integer("new_posts").notNull().default(0),
  newUsers: integer("new_users").notNull().default(0),
  activeUsers: integer("active_users").notNull().default(0),
  repliedThreads: integer("replied_threads").notNull().default(0),
  solvedThreads: integer("solved_threads").notNull().default(0),
  reportsOpened: integer("reports_opened").notNull().default(0),
  reportsResolved: integer("reports_resolved").notNull().default(0),
  /** 中位数可能是 null：那天没有新主题，就没有「首回复时长」这个事实。 */
  medianFirstReplyMinutes: numeric("median_first_reply_minutes", { precision: 10, scale: 2 }),
  computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
});

export type PostRevisionRow = typeof postRevisions.$inferSelect;
export type MetricsDailyRow = typeof metricsDaily.$inferSelect;
export type NewMetricsDailyRow = typeof metricsDaily.$inferInsert;

/** 键值表：类型与取值范围由 modules/settings/catalog.ts 统一规定，不许读写处各猜一套 */
export const siteSettings = pgTable("site_settings", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  /** 谁改的。人删了不抹掉这条设置，所以是 set null 而不是 cascade。 */
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
});

/** 一条授权一行，主键 (用户, 权限) 天然幂等；另记谁在何时授的 */
export const adminPrivilegeGrants = pgTable(
  "admin_privilege_grants",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 'admin:users' / 'admin:boards' / … 取值范围由 ADMIN_PRIVILEGES 收口。 */
    privilege: varchar("privilege", { length: 64 }).notNull(),
    grantedBy: uuid("granted_by").references(() => users.id, { onDelete: "set null" }),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.privilege] }),
    index("admin_privilege_grants_user_idx").on(table.userId),
  ],
);

/** 组上放权限、成员表放人；permissions 用 jsonb 数组，键取值由代码目录收口并读取时过滤 */
export const permissionGroups = pgTable(
  "permission_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 32 }).notNull(),
    name: varchar("name", { length: 32 }).notNull(),
    description: varchar("description", { length: 200 }),
    permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
    /** 内置组不可删除、标识不可改：users.role 仍指向它，删掉会让一整档人失权 */
    isBuiltin: boolean("is_builtin").notNull().default(false),
    /** 绑定到哪一档角色，null = 纯自定义组；主组由 users.role 决定，附加组走成员表 */
    role: userRole("role"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("permission_groups_slug_lower_idx").on(sql`lower(${table.slug})`),
    // 一档角色只能绑一个组；null 不参与唯一性，所以自定义组可以有任意多个。
    uniqueIndex("permission_groups_role_idx").on(table.role),
  ],
);

export const permissionGroupMembers = pgTable(
  "permission_group_members",
  {
    groupId: uuid("group_id")
      .notNull()
      .references(() => permissionGroups.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.userId] }),
    index("permission_group_members_user_idx").on(table.userId),
  ],
);

/** 一人一码换成计数式：核销用带条件的 update 原子占用，避免先读后写用超次数 */
export const invitationCodes = pgTable(
  "invitation_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 明文码。邀请码本身就是凭据，不需要额外加密：它没有绑人，谁拿到都能用。 */
    code: varchar("code", { length: 32 }).notNull(),
    /** 给人看的备注，例如「发给某某社区」。 */
    note: varchar("note", { length: 200 }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** 0 = 不限次数。 */
    maxUses: integer("max_uses").notNull().default(1),
    usedCount: integer("used_count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** 作废时间。作废不做物理删除：这条码用过谁要查得到。 */
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("invitation_codes_code_idx").on(table.code),
    index("invitation_codes_created_idx").on(table.createdAt),
  ],
);

/** 谁用哪条码进来，独立成表以便从码侧查审计与来源 */
export const invitationRedemptions = pgTable(
  "invitation_redemptions",
  {
    codeId: uuid("code_id")
      .notNull()
      .references(() => invitationCodes.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    usedAt: timestamp("used_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.codeId, table.userId] })],
);
/** provider 即使只有 local 也单独存列，换对象存储时不靠环境变量猜；key 为磁盘相对路径 */
export const files = pgTable(
  "files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: varchar("key", { length: 120 }).notNull(),
    filename: varchar("filename", { length: 255 }).notNull(),
    mimeType: varchar("mime_type", { length: 64 }).notNull(),
    size: integer("size").notNull(),
    /** 图片的像素尺寸，非图片为 null。前端排版要靠它预留位置，否则加载时会跳。 */
    width: integer("width"),
    height: integer("height"),
    provider: varchar("provider", { length: 16 }).notNull().default("local"),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("files_key_idx").on(table.key),
    index("files_uploader_idx").on(table.uploadedBy, table.createdAt),
  ],
);
/** 只存 sha256(token)，明文仅出现在邮件；两种用途共用一张表，kind 为固定枚举 */
export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 24 }).notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("auth_tokens_hash_idx").on(table.tokenHash),
    index("auth_tokens_user_idx").on(table.userId, table.kind, table.createdAt),
  ],
);

/** 新邮箱先存这里，点确认链接后才写回 users.email；一人只保留一条，重复发起即覆盖 */
export const emailChanges = pgTable(
  "email_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    newEmail: varchar("new_email", { length: 254 }).notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("email_changes_hash_idx").on(table.tokenHash),
    index("email_changes_user_idx").on(table.userId, table.createdAt),
  ],
);

/** 绑定键是 provider + providerAccountId，不用邮箱；email 列只作排障留痕 */
export const oauthAccounts = pgTable(
  "oauth_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: varchar("provider", { length: 32 }).notNull(),
    providerAccountId: varchar("provider_account_id", { length: 191 }).notNull(),
    /** 上游当时声明的邮箱，仅供后台排障。 */
    email: varchar("email", { length: 254 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("oauth_accounts_provider_account_idx").on(
      table.provider,
      table.providerAccountId,
    ),
    index("oauth_accounts_user_idx").on(table.userId),
  ],
);

/** credentialId 唯一且建索引，是登录路径唯一一次查询；同步型凭据 counter 恒 0，校验须放行 */
export const passkeys = pgTable(
  "passkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialId: text("credential_id").notNull(),
    publicKey: text("public_key").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull().default(0),
    /** 认证器报告的传输方式，逗号分隔；只用来给下次认证做提示。 */
    transports: varchar("transports", { length: 128 }),
    /** singleDevice | multiDevice，注册时由认证器声明。 */
    deviceType: varchar("device_type", { length: 32 }).notNull(),
    /** 是否可同步（云备份）。同步凭据的 counter 恒为 0。 */
    backedUp: boolean("backed_up").notNull().default(false),
    /** 用户自己起的名字，用于在设置页区分「这台笔记本」「那把钥匙」。 */
    name: varchar("name", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("passkeys_credential_idx").on(table.credentialId),
    index("passkeys_user_idx").on(table.userId),
  ],
);

/** 挑战须服务端记住且用后作废，不能塞 cookie；userId 可空以支持无用户名登录 */
export const webauthnChallenges = pgTable(
  "webauthn_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    challenge: varchar("challenge", { length: 128 }).notNull(),
    /** registration | authentication */
    kind: varchar("kind", { length: 24 }).notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("webauthn_challenges_challenge_idx").on(table.challenge),
    index("webauthn_challenges_user_idx").on(table.userId, table.kind),
  ],
);

/** 积分账本：currencies / accounts / transactions 三表，余额与流水必须在同一事务里写（见 currency/service.ts）。 */

/** code 是业务代码唯一认的身份，名字与符号可改、code 改了等于换币种，不允许 */
export const currencies = pgTable(
  "currencies",
  {
    code: varchar("code", { length: 20 }).primaryKey(),
    name: varchar("name", { length: 50 }).notNull(),
    /** 展示用的符号，为空时前端只显示数字。 */
    symbol: varchar("symbol", { length: 10 }),
    /** 金额只支持整数：允许 0.5 分会让每处额度比较都要处理浮点误差 */
    isActive: boolean("is_active").notNull().default(true),
    /** 新用户注册即有的初始余额。 */
    initialBalance: integer("initial_balance").notNull().default(0),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("currencies_position_idx").on(table.position)],
);

/** 一个用户一种货币一行，没有账户即余额 0；totalEarned/totalSpent 与 balance 同一事务更新 */
export const currencyAccounts = pgTable(
  "currency_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    currencyCode: varchar("currency_code", { length: 20 })
      .notNull()
      .references(() => currencies.code, { onDelete: "cascade" }),
    balance: integer("balance").notNull().default(0),
    totalEarned: integer("total_earned").notNull().default(0),
    totalSpent: integer("total_spent").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("currency_accounts_user_currency_idx").on(table.userId, table.currencyCode),
    index("currency_accounts_currency_idx").on(table.currencyCode, table.balance),
  ],
);

/** 只追加不改不删；referenceType + referenceId 记录来源，用于回溯与去重 */
export const currencyTransactions = pgTable(
  "currency_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    currencyCode: varchar("currency_code", { length: 20 }).notNull(),
    /** 正数 = 收入，负数 = 支出。存正负而不是存方向字段 + 正数，读的时候不用再拼。 */
    amount: integer("amount").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    type: varchar("type", { length: 32 }).notNull(),
    referenceType: varchar("reference_type", { length: 32 }),
    referenceId: varchar("reference_id", { length: 100 }),
    /** 打赏时的对方。做「我打赏过谁」和通知都要用。 */
    relatedUserId: uuid("related_user_id").references(() => users.id, { onDelete: "set null" }),
    description: varchar("description", { length: 200 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("currency_transactions_user_idx").on(table.userId, table.createdAt),
    index("currency_transactions_currency_idx").on(table.currencyCode, table.createdAt),
    index("currency_transactions_type_idx").on(table.type, table.createdAt),
    // 去重键：同一个来源事件 + 类型只该入账一次。
    index("currency_transactions_ref_idx").on(table.referenceType, table.referenceId),
  ],
);

/** lastDay 存 YYYY-MM-DD 而非时间戳，判断「今天签过没有」即字符串相等 */
export const checkIns = pgTable(
  "check_ins",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    lastDay: date("last_day").notNull(),
    streak: integer("streak").notNull().default(1),
    totalDays: integer("total_days").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("check_ins_last_day_idx").on(table.lastDay)],
);

/** 打赏记录：楼层被删则跟着删（钱不退），流水保留不改写 */
export const postRewards = pgTable(
  "post_rewards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    fromUserId: uuid("from_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    toUserId: uuid("to_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    currencyCode: varchar("currency_code", { length: 20 }).notNull(),
    message: varchar("message", { length: 100 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("post_rewards_post_idx").on(table.postId, table.createdAt),
    index("post_rewards_to_user_idx").on(table.toUserId, table.createdAt),
  ],
);

/** 积分等级只管展示与权益，与信任等级互不阻塞；门槛用累计获得而非当前余额 */
export const levelTiers = pgTable(
  "level_tiers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    level: integer("level").notNull(),
    name: varchar("name", { length: 24 }).notNull(),
    minEarned: integer("min_earned").notNull().default(0),
    color: varchar("color", { length: 16 }).notNull().default("neutral"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("level_tiers_level_idx").on(table.level)],
);

/** 每级一行，条件组存 JSON；规则只整份编辑、无需按条件查询，故不拆表 */
export const trustRules = pgTable(
  "trust_rules",
  {
    level: integer("level").primaryKey(),
    name: varchar("name", { length: 24 }).notNull(),
    description: varchar("description", { length: 120 }).notNull().default(""),
    minPoints: integer("min_points").notNull().default(0),
    limits: jsonb("limits").notNull().default(sql`'{}'::jsonb`),
    /** [{ conditions: [{ type, value }] }]，组内 AND、组间 OR。 */
    groups: jsonb("groups").notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
);

export const lotteryEntries = pgTable(
  "lottery_entries",
  {
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.threadId, table.userId] })],
);

export const quests = pgTable(
  "quests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 40 }).notNull(),
    title: varchar("title", { length: 80 }).notNull(),
    period: varchar("period", { length: 16 }).notNull().default("daily"),
    metric: varchar("metric", { length: 32 }).notNull(),
    target: integer("target").notNull().default(1),
    rewardPoints: integer("reward_points").notNull().default(10),
    actionHref: varchar("action_href", { length: 120 }).notNull().default("/"),
    actionLabel: varchar("action_label", { length: 24 }).notNull().default("去看看"),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("quests_slug_lower_idx").on(sql`lower(${table.slug})`)],
);

export const questClaims = pgTable(
  "quest_claims",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    questId: uuid("quest_id")
      .notNull()
      .references(() => quests.id, { onDelete: "cascade" }),
    periodKey: varchar("period_key", { length: 16 }).notNull(),
    progress: integer("progress").notNull().default(0),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.questId, table.periodKey] })],
);

export const achievements = pgTable(
  "achievements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 40 }).notNull(),
    title: varchar("title", { length: 60 }).notNull(),
    description: varchar("description", { length: 160 }).notNull(),
    category: varchar("category", { length: 24 }).notNull().default("post"),
    tier: varchar("tier", { length: 16 }).notNull().default("bronze"),
    metric: varchar("metric", { length: 32 }).notNull(),
    target: integer("target").notNull().default(1),
    rewardPoints: integer("reward_points").notNull().default(20),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("achievements_slug_lower_idx").on(sql`lower(${table.slug})`)],
);

export const userAchievements = pgTable(
  "user_achievements",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    achievementId: uuid("achievement_id")
      .notNull()
      .references(() => achievements.id, { onDelete: "cascade" }),
    unlockedAt: timestamp("unlocked_at", { withTimezone: true }).notNull().defaultNow(),
    pinned: boolean("pinned").notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.userId, table.achievementId] })],
);

/** 一行 = 一人 + 一主题，反复看只更新时间不新增；seconds 取最长停留而非累加 */
export const threadReads = pgTable(
  "thread_reads",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    seconds: integer("seconds").notNull().default(0),
    /** 读到过的最大楼层号，列表据此算未读回复、详情页据此跳回上次位置 */
    lastFloor: integer("last_floor").notNull().default(0),
    firstReadAt: timestamp("first_read_at", { withTimezone: true }).notNull().defaultNow(),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.threadId] }),
    index("thread_reads_user_idx").on(table.userId),
  ],
);

/** 浏览量去重账本：一行 = 一访客 + 一主题，仅首次插入时 +1；viewerKey 为不可逆 HMAC 指纹 */
export const threadViews = pgTable(
  "thread_views",
  {
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    /** 'u:<userId>' 或 'g:<指纹>'。长度上限按最长的那种取 64。 */
    viewerKey: varchar("viewer_key", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.threadId, table.viewerKey] })],
);

/** 主题收藏：一行 = 一用户 + 一主题 */
export const bookmarks = pgTable(
  "bookmarks",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.threadId] }),
    index("bookmarks_user_idx").on(table.userId, table.createdAt),
  ],
);

/** 关注成员：一行 = 关注者 → 被关注者；不许关注自己 */
export const follows = pgTable(
  "follows",
  {
    followerId: uuid("follower_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    followeeId: uuid("followee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.followerId, table.followeeId] }),
    // 主键前缀已覆盖「我关注了谁」；「谁关注了我」与粉丝列表排序走这条
    index("follows_followee_idx").on(table.followeeId, table.createdAt),
    check("follows_not_self", sql`${table.followerId} <> ${table.followeeId}`),
  ],
);

/** 关注版块：有新主题时通知 */
export const boardFollows = pgTable(
  "board_follows",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.boardId] }),
    index("board_follows_board_idx").on(table.boardId),
  ],
);

/** 关注标签：有新主题时通知 */
export const tagFollows = pgTable(
  "tag_follows",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.tagId] }),
    index("tag_follows_tag_idx").on(table.tagId),
  ],
);

/** 积分商店商品：后台自定义；effect 决定买到后做什么，目前只有主题高亮 */
export const shopItems = pgTable(
  "shop_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 40 }).notNull(),
    title: varchar("title", { length: 60 }).notNull(),
    description: varchar("description", { length: 160 }).notNull().default(""),
    price: integer("price").notNull(),
    /** null = 站点默认货币 */
    currencyCode: varchar("currency_code", { length: 20 }),
    /** 效果类型。加新效果时这里与前端文案、购买逻辑一起加 */
    effect: varchar("effect", { length: 24 }).notNull().default("thread_highlight"),
    /** 主题高亮天数；其它效果按需解释 */
    durationDays: integer("duration_days").notNull().default(3),
    /** 兑换码效果生成的码前缀，如 TIEZ-XXXX */
    codePrefix: varchar("code_prefix", { length: 12 }).notNull().default("TIEZ"),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("shop_items_slug_lower_idx").on(sql`lower(${table.slug})`)],
);

/** 商店兑换码：买下「兑换码」类商品时生成，外部兑换站凭接口密钥核销 */
export const redemptionCodes = pgTable(
  "redemption_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => shopItems.id, { onDelete: "restrict" }),
    buyerId: uuid("buyer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 明文码：它本身就是凭据，谁拿到都能核销，不绑设备 */
    code: varchar("code", { length: 40 }).notNull(),
    status: varchar("status", { length: 12 }).notNull().default("issued"),
    note: varchar("note", { length: 200 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("redemption_codes_code_idx").on(table.code),
    index("redemption_codes_buyer_idx").on(table.buyerId, table.createdAt),
  ],
);

/** 浏览器推送订阅（Web Push）：一台设备一行，endpoint 失效（404/410）时删除 */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("push_subscriptions_endpoint_idx").on(table.endpoint),
    index("push_subscriptions_user_idx").on(table.userId),
  ],
);

export type TrustRuleRow = typeof trustRules.$inferSelect;
export type ThreadReadRow = typeof threadReads.$inferSelect;
export type ThreadViewRow = typeof threadViews.$inferSelect;

export type CurrencyRow = typeof currencies.$inferSelect;
export type CurrencyAccountRow = typeof currencyAccounts.$inferSelect;
export type CurrencyTransactionRow = typeof currencyTransactions.$inferSelect;
export type CheckInRow = typeof checkIns.$inferSelect;
export type PostRewardRow = typeof postRewards.$inferSelect;
export type LevelTierRow = typeof levelTiers.$inferSelect;

export type SiteSettingRow = typeof siteSettings.$inferSelect;
export type NewSiteSettingRow = typeof siteSettings.$inferInsert;
export type AdminPrivilegeGrantRow = typeof adminPrivilegeGrants.$inferSelect;
export type NewAdminPrivilegeGrantRow = typeof adminPrivilegeGrants.$inferInsert;
export type PermissionGroupRow = typeof permissionGroups.$inferSelect;
export type NewPermissionGroupRow = typeof permissionGroups.$inferInsert;
export type PermissionGroupMemberRow = typeof permissionGroupMembers.$inferSelect;
export type InvitationCodeRow = typeof invitationCodes.$inferSelect;
export type NewInvitationCodeRow = typeof invitationCodes.$inferInsert;
export type InvitationRedemptionRow = typeof invitationRedemptions.$inferSelect;
export type FileRow = typeof files.$inferSelect;
export type NewFileRow = typeof files.$inferInsert;
export type AuthTokenRow = typeof authTokens.$inferSelect;
export type NewAuthTokenRow = typeof authTokens.$inferInsert;
export type DirectMessageRow = typeof directMessages.$inferSelect;
export type NewDirectMessageRow = typeof directMessages.$inferInsert;
export type UserBlockRow = typeof userBlocks.$inferSelect;
export type NewUserBlockRow = typeof userBlocks.$inferInsert;
