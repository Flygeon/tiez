import { relations, sql, type SQL } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  customType,
  date,
  index,
  jsonb,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/**
 * tsvector 没有内置的列类型。
 *
 * 它只读不写（值由生成列表达式算出来），所以 mapToDriverValue 直接把字符串
 * 原样交出去——真正写入的永远是 title_tokens / body_tokens，不是这一列。
 */
const tsvector = customType<{ data: string; driverData: string }>({
  dataType: () => "tsvector",
});

/**
 * 表按里程碑逐个落地，不一次性写完全部 12 张。
 * M0：users / sessions（让 session 鉴权链路真的跑起来）。
 * M1：boards / threads / posts / tags / thread_tags（只读浏览所需）。
 * M2：reactions（点赞）。
 * M3：subscriptions / notifications + threads.search_vector。
 * M4：reports / audit_logs（审计用触发器禁止 update/delete）。
 * M5：entries / entry_sources / entry_revisions / links（知识沉淀与双链）。
 * M15：titles / permission_groups / permission_group_members（头衔与自定义权限组）。
 * 每一张表在被真实查询验证过之前，都只是把猜测固化成了迁移文件。
 */

export const userRole = pgEnum("user_role", ["member", "veteran", "moderator", "admin"]);
export const userStatus = pgEnum("user_status", ["active", "suspended", "deleted"]);
export const threadStatus = pgEnum("thread_status", ["open", "locked", "archived"]);

/**
 * 主题类型。
 *
 * 提问帖才开放「采纳最佳答案」；公告只有维护者能发；投票帖带一组选项，
 * 票数不存计数器而是现算，避免「重算一次就漂一点」的经典问题。
 */
export const threadKind = pgEnum("thread_kind", ["discussion", "question", "announcement", "poll"]);

/**
 * 投票结果的可见范围。
 *
 * public 即时可见；after_vote 投完才看到；author_only 只有发帖人看得到，
 * 其他人投完也不知道结果。存一条枚举在主题上，而不是每个选项一条。
 */
export const pollVisibility = pgEnum("poll_visibility", ["public", "after_vote", "author_only"]);
export const postState = pgEnum("post_state", ["visible", "hidden", "deleted"]);
export const reportStatus = pgEnum("report_status", ["open", "accepted", "rejected"]);
export const entryStatus = pgEnum("entry_status", ["draft", "published", "archived"]);
export const linkSource = pgEnum("link_source", ["entry", "post"]);
export const notifyKind = pgEnum("notify_kind", [
  "reply",
  "mention",
  "thread_post",
  "badge",
  "moderation",
  "reward",
]);
export const subMode = pgEnum("sub_mode", ["watching", "tracking", "normal", "muted"]);

/**
 * 头衔。
 *
 * 和 NodeBBS 的勋章不同，这里不做「事件触发 + 人工补发」那一套：门槛只有三个
 * 可加总的数字（发帖、获赞、注册天数），每次刷新信任等级时顺手算一遍就够。
 * 一旦引入「手动授予」，就要有人负责授予，而没有人负责的东西最终会烂在那里。
 *
 * 三个门槛是与的关系，0 表示不要求。priority 只用来决定「同时够到多个头衔时
 * 展示哪一个」，数字大的赢；它不参与解锁判定。
 */
export const titles = pgTable(
  "titles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 32 }).notNull(),
    name: varchar("name", { length: 24 }).notNull(),
    description: varchar("description", { length: 120 }),
    minPosts: integer("min_posts").notNull().default(0),
    minLikes: integer("min_likes").notNull().default(0),
    minDays: integer("min_days").notNull().default(0),
    priority: integer("priority").notNull().default(0),
    /**
     * 停用而不是删除：已经挂着这个头衔的人不会在某一刻突然变成空白，
     * 自动选择只是不再把它算进来。
     */
    isActive: boolean("is_active").notNull().default(true),
  },
  (table) => [
    uniqueIndex("titles_slug_lower_idx").on(sql`lower(${table.slug})`),
    index("titles_priority_idx").on(table.priority),
  ],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    handle: varchar("handle", { length: 32 }).notNull(),
    email: varchar("email", { length: 254 }).notNull(),
    displayName: varchar("display_name", { length: 64 }).notNull(),
    /**
     * argon2id 哈希。永远不存明文，也永远不返回给客户端。
     *
     * 可空：走 OAuth 建出来的账号从来没设过密码。让它空着，登录逻辑据
     * 「有没有哈希」判断该不该走密码比对 —— 比塞一个假的、永远验不过的
     * 哈希要诚实，也省得每次登录都白跑一遍昂贵的 argon2id。
     */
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
    /**
     * 邮箱验证时间。null = 没验证过。
     *
     * 站点没配邮件通道时，注册会直接把它填上：没有发信能力却要求验证邮箱，
     * 结果是把所有新用户永久锁在「待验证」里。这里不假装验证过，只是承认
     * 「本站没有这道门」——它没有门，就不该把人挡在门口。
     */
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    /**
     * 用户自己选的头衔。null = 交给统计自动选。
     *
     * 手选的也要过解锁校验：允许展示一个自己还没够到的头衔，等于让头衔变成
     * 一个自由填写的昵称字段。够不到的时候选择会被清空并回落到自动值。
     */
    titleId: uuid("title_id").references(() => titles.id, { onDelete: "set null" }),
  },
  (table) => [
    // handle 与 email 都按小写唯一：LinZhiYuan 和 linzhiyuan 是同一个人，
    // 不然会出现两个视觉上完全一样的账号。
    uniqueIndex("users_handle_lower_idx").on(sql`lower(${table.handle})`),
    uniqueIndex("users_email_lower_idx").on(sql`lower(${table.email})`),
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
    /**
     * 绝对过期：创建时算好，之后不再改动（见 lib/session.ts）。
     *
     * 不滑动续期是有意的 —— 滑动续期意味着只要一直有人用这条 cookie 它就永不过期，
     * 一个被偷走的会话也就永远有效。到点重登一次，成本远低于此。
     */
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

/**
 * 板块版主。
 *
 * 与 admin_privilege_grants 的区别：那里给的是「后台的一扇门」，这里给的是
 * 「一个板块里的维护权」。有了这一行的人可以锁/归档该板块的主题、隐藏该板块
 * 的楼层，但碰不到别的板块，也碰不到账号与站点设置。
 *
 * 这是一张加法表：role = moderator 仍然是全站维护者，admin 仍然全站，
 * 只有「本来不是维护者的人」才需要这一行。做成减法（维护者必须有行否则无权）
 * 会让升级那一刻所有维护者突然失权。
 */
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
    /**
     * 「置顶 / 精华 / 已解决」是三个互相独立的布尔位，不是 thread_status 的枚举值。
     * 塞进一个枚举会产生 2³ 种组合，而实际只需要三个独立的开关。
     */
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
    lastPostedAt: timestamp("last_posted_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * 软删除时刻。null = 正常。
     *
     * 与 status = 'archived' 是两件事：归档是「沉下去了但还找得到」，
     * 删除是「作者或维护者决定它不该继续存在」。删掉的楼层与订阅都留着，
     * 但所有列表、详情、检索、feed 都把它过滤掉 —— 于是它只剩一个空壳，
     * 谁也读不到，恢复时又不用重建任何关联。
     */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** jieba 切好的标题词，空格分隔。tsvector 的内置解析器不切中文。 */
    titleTokens: text("title_tokens").notNull().default(""),
    /** jieba 切好的首楼正文词。 */
    bodyTokens: text("body_tokens").notNull().default(""),
    /**
     * 检索向量，由上面两列算出来，不需要也不能手动写。
     *
     * 权重分开：标题命中比正文命中更相关，排序时 ts_rank 会用它。
     * 用 'simple' 配置是因为分词已经在 Node 侧做完了，这里只需要按空格切分——
     * 换成 'english' 反而会把中文词当停用词丢掉。
     */
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('simple', coalesce(${threads.titleTokens}, '')), 'A') || setweight(to_tsvector('simple', coalesce(${threads.bodyTokens}, '')), 'B')`,
    ),
  },
  (table) => [
    index("threads_board_recent_idx").on(table.boardId, table.lastPostedAt),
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
    unique("posts_thread_floor_unq").on(table.threadId, table.floor),
    index("posts_thread_floor_idx").on(table.threadId, table.floor),
    index("posts_author_recent_idx").on(table.authorId, table.createdAt),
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

/**
 * 点赞。
 *
 * 主键是 (post_id, user_id) 而不是自增 id：同一个人对同一层只能赞一次，
 * 这个约束由数据库保证，不靠应用层先查再插（那有竞态）。
 * 计数不存列上，查的时候 count(*) —— 点赞是低频操作，
 * 而多存一个计数列意味着每次点赞都要更新一行热门数据，得不偿失。
 */
/**
 * 投票选项。
 *
 * 只存标签与顺序，票数在读取时 count 出来：一个计数器列意味着每次投票都要
 * 更新两处（票行 + 计数器），并发下还得加锁，而投票的读频率远低于写。
 */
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

/**
 * 一张票。
 *
 * (thread_id, user_id) 唯一：一人一票。想改票就 upsert 换 option_id，
 * 唯一索引让「同一个人的第二票」变成更新而不是新行。
 */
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

/**
 * 订阅。
 *
 * 四档语义（来自 spec 2.2）：
 *   muted    —— 不提醒，但主题还在「我参与的」列表里
 *   normal   —— 只在被直接回复、被 @ 时提醒（默认）
 *   tracking —— 这个主题的每一层新回复都提醒
 *   watching —— 与 tracking 相同的提醒强度，额外进入侧栏的「关注中」
 *
 * 主键是 (user_id, thread_id)：一个人对一个主题只有一条订阅，
 * 换档就是更新这一行，不是插新行。
 */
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

/**
 * 站内通知。
 *
 * 不存文案：存的是「谁、对哪个主题的哪一层、做了什么」，文案在前端拼。
 * 理由是把文案固化进数据库之后，改一次措辞就要写一次数据迁移；
 * 而且文案要按收件人视角变化（「你被回复了」vs「有人回复了林知远」），
 * 存进表里的那一份必然只对一种视角成立。
 *
 * read_at 是时间戳而不是布尔：已读时刻本身有用（「三天前的未读」），
 * 且 null 天然表示未读，不需要额外的默认值约定。
 */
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

/**
 * 私信（direct message）。
 *
 * 只做一对一：一张表两条索引，收件箱与发件箱各自走自己的顺序。
 * 不做「会话表 + 消息表」的两层结构 —— 那层会话行除了最后一条消息的快照之外
 * 没有别的内容，而快照本来就可以从消息里取（见 messages/repo.ts 的会话查询）。
 * 少一张表就少一处「会话最后一条指向哪条消息」的同步义务。
 *
 * 正文用 varchar(2000)：私信是对话，不是文章；限长也顺手把「拿私信当存储用」挡在门外。
 */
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

/**
 * 屏蔽。
 *
 * 语义只有一条：**你们两个之间发不出私信了**，双向计算 ——
 * 我屏蔽你，你发不进来；我也不再往你那儿发，否则屏蔽成了「只读拦截」，
 * 被屏蔽的人还在对着一个不会回话的对话框说话。
 *
 * 不隐藏历史、不隐藏公开帖子：论坛的内容本来就是公开的，
 * 屏蔽是私信频道的开关，不是把人从站里抹掉。
 */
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
/**
 * 条目（entry）。
 *
 * 与主题的分工：主题是按时间追加的对话，楼层只增不改；
 * 条目是可以反复重写的单篇文档，每次保存 +1 版本。
 * 它**不是**把最佳答案复制一份 —— 它是人重新写的，
 * 所以用 entry_sources 记录「这段结论来自哪些讨论」。
 */
export const entries = pgTable(
  "entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** /w/:slug，同时是 [[链接]] 的解析键。小写唯一。 */
    slug: varchar("slug", { length: 120 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    /** 服务端 sanitize 后的 HTML，前端只渲染这个。 */
    bodyHtml: text("body_html").notNull(),
    bodyText: text("body_text").notNull(),
    /** jieba 切好的词，与 threads 用同一套函数。 */
    bodyTokens: text("body_tokens").notNull().default(""),
    /** 标题也要切：检索时标题权重比正文高。 */
    titleTokens: text("title_tokens").notNull().default(""),
    status: entryStatus("status").notNull().default("draft"),
    /** 每次保存 +1。用于版本历史与「你改的是第几版」。 */
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** 与 threads.search_vector 同一套权重：标题 A、正文 B。 */
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('simple', coalesce(${entries.titleTokens}, '')), 'A') || setweight(to_tsvector('simple', coalesce(${entries.bodyTokens}, '')), 'B')`,
    ),
  },
  (table) => [
    uniqueIndex("entries_slug_lower_idx").on(sql`lower(${table.slug})`),
    index("entries_search_idx").using("gin", table.searchVector),
    // 公开列表只查已发布，部分索引比全表扫快得多。
    index("entries_published_idx").on(table.updatedAt).where(sql`${table.status} = 'published'`),
    index("entries_title_trgm_idx").using("gin", sql`${table.title} gin_trgm_ops`),
  ],
);

/** 条目的素材：它引用了哪些主题。「这一节的数字来自这个主题」。 */
export const entrySources = pgTable(
  "entry_sources",
  {
    entryId: uuid("entry_id")
      .notNull()
      .references(() => entries.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    note: text("note"),
  },
  (table) => [primaryKey({ columns: [table.entryId, table.threadId] })],
);

/** 版本历史。每次保存写一条，不覆盖旧的。 */
export const entryRevisions = pgTable(
  "entry_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => entries.id, { onDelete: "cascade" }),
    editorId: uuid("editor_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    bodyHtml: text("body_html").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("entry_revisions_entry_idx").on(table.entryId, table.version)],
);

/**
 * 双链关系表。
 *
 * 写入时把 [[slug]] 解析成真实关系存下来，反链就是一次索引查询；
 * 不这么做的话每次都要把全站 HTML 扫一遍去找 [[。
 *
 * check 约束保证「恰好一个来源列非空」—— 这条规则如果只在应用层判，
 * 迟早会出现一条既没有 source_entry_id 也没有 source_post_id 的孤儿行。
 */
export const links = pgTable(
  "links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    targetEntryId: uuid("target_entry_id")
      .notNull()
      .references(() => entries.id, { onDelete: "cascade" }),
    sourceType: linkSource("source_type").notNull(),
    sourceEntryId: uuid("source_entry_id").references(() => entries.id, {
      onDelete: "cascade",
    }),
    sourcePostId: uuid("source_post_id").references(() => posts.id, {
      onDelete: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("links_entry_unique_idx")
      .on(table.targetEntryId, table.sourceEntryId)
      .where(sql`${table.sourceType} = 'entry'`),
    uniqueIndex("links_post_unique_idx")
      .on(table.targetEntryId, table.sourcePostId)
      .where(sql`${table.sourceType} = 'post'`),
    index("links_source_entry_idx")
      .on(table.sourceEntryId)
      .where(sql`${table.sourceType} = 'entry'`),
    index("links_source_post_idx")
      .on(table.sourcePostId)
      .where(sql`${table.sourceType} = 'post'`),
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

export const entriesRelations = relations(entries, ({ one, many }) => ({
  createdByUser: one(users, { fields: [entries.createdBy], references: [users.id] }),
  updatedByUser: one(users, { fields: [entries.updatedBy], references: [users.id] }),
  sources: many(entrySources),
  revisions: many(entryRevisions),
}));

export const entrySourcesRelations = relations(entrySources, ({ one }) => ({
  entry: one(entries, { fields: [entrySources.entryId], references: [entries.id] }),
  thread: one(threads, { fields: [entrySources.threadId], references: [threads.id] }),
}));

export const entryRevisionsRelations = relations(entryRevisions, ({ one }) => ({
  entry: one(entries, { fields: [entryRevisions.entryId], references: [entries.id] }),
  editor: one(users, { fields: [entryRevisions.editorId], references: [users.id] }),
}));

export const linksRelations = relations(links, ({ one }) => ({
  targetEntry: one(entries, { fields: [links.targetEntryId], references: [entries.id] }),
  sourceEntry: one(entries, { fields: [links.sourceEntryId], references: [entries.id] }),
  sourcePost: one(posts, { fields: [links.sourcePostId], references: [posts.id] }),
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
/**
 * 举报。
 *
 * post 与 thread 两个目标都可空，但业务上至少有一个——由 CHECK 约束保证。
 * 不建成「一个 target_id + target_type」的泛化结构：那样每次查都要先看类型
 * 再决定 join 哪张表，而这里只可能有两种目标。
 */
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
    /**
     * 同一人对同一目标只能有一条待处理举报：重复点举报不该把队列刷爆。
     *
     * 三个列都必须 coalesce 成非空：唯一索引里 NULL 彼此不相等，
     * 而举报的两个目标里总有一个是 NULL（举报楼层时 thread_id 为空）。
     * 不包 coalesce 的话，这条索引对「举报同一楼层」完全不起作用 ——
     * 实测在同一目标上留下了两条 open 举报。
     */
    uniqueIndex("reports_open_unique_idx")
      .on(
        table.reporterId,
        sql`coalesce(${table.postId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
        sql`coalesce(${table.threadId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      )
      .where(sql`${table.status} = 'open'`),
  ],
);

/**
 * 审计日志。
 *
 * 只插入，永不更新或删除 —— 这条规则由数据库触发器强制（见迁移里的
 * audit_logs_immutable），不是文档里的君子协定。应用层只要试图改它就会收到
 * 一个 raise exception，测试里第 M4 条验收就是打这个。
 *
 * actor_id 不设 onDelete cascade：删掉一个用户不该抹掉他做过的事。
 */
export const auditLogs = pgTable(
  "audit_logs",
  {
    // bigserial 而不是 uuid：审计日志按时间顺序读，自增主键天然有序且更省空间。
    id: bigserial("id", { mode: "number" }).primaryKey(),
    /**
     * 操作者。
     *
     * **onDelete 必须是 restrict，不能是 set null**：
     * 审计表有触发器禁止一切 UPDATE，而 SET NULL 正是通过 UPDATE 实现的 ——
     * 于是「删除一个有审计记录的用户」会得到
     * 「audit_logs 只允许插入，不允许 UPDATE 操作」这种看不懂的错误（实测确认）。
     *
     * restrict 让失败原因直接指向真正的问题：这个人有审计记录，不能删。
     * 清理账号应该走软删除（status = 'deleted'），审计留痕不能被抹掉。
     */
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
/**
 * 每日指标快照。
 *
 * 每天算一次、用 upsert 幂等写入 —— **可重跑是硬要求**：
 * 算错了要能原地重算，而不是先删表再来一遍。
 *
 * 不建物化视图：物化视图的刷新是「全量重算 + 换表」，数据量大之后会锁住查询；
 * 而这里需要的是「补齐某一天的快照」，一条 upsert 就够。
 */
/**
 * 楼层修订历史。
 *
 * spec 5.3 要求「编辑楼层写 post_revisions」，但 M2 当时只 bump 了 editCount，
 * 没有留档 —— 那意味着「已编辑 3 次」这个提示背后没有任何可查证的内容。
 * 补上这张表之后，编辑才真的可追溯。
 */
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
export type EntryRow = typeof entries.$inferSelect;
export type NewEntryRow = typeof entries.$inferInsert;
export type EntrySourceRow = typeof entrySources.$inferSelect;
export type EntryRevisionRow = typeof entryRevisions.$inferSelect;
export type LinkRow = typeof links.$inferSelect;
export type NewLinkRow = typeof links.$inferInsert;

/**
 * 站点设置。
 *
 * 为什么是键值表而不是一列一个字段：设置项会随版本增加（注册开关、
 * 发帖长度上限、条目门槛……），每加一项就改表结构意味着每加一项都要迁移；
 * 键值表只要往 catalog 里加一条。
 *
 * 代价是 value 变成了 jsonb，类型信息从数据库挪到了代码里 ——
 * 所以「这一项是什么类型、允许什么范围」必须由 modules/settings/catalog.ts
 * 统一规定，不允许在读写处各猜一套。
 */
export const siteSettings = pgTable("site_settings", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  /** 谁改的。人删了不抹掉这条设置，所以是 set null 而不是 cascade。 */
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
});

/**
 * 细粒度后台权限。
 *
 * 为什么不是给 users 加一个 privileges 文本数组：授权这件事本身有事实要记 ——
 * 谁在什么时候授的。数组列里没有位置放这两条，而「谁授的」正是出事时要查的东西。
 *
 * 一条授权一行，主键是（用户，权限），重复授予因此天然幂等。
 */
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

/**
 * 自定义权限组。
 *
 * 与 admin_privilege_grants 的关系是「一批人 + 一组权限」被存成两行：
 * 组上放权限，成员表上放人。给新来的人开同一套权限时，不需要把他逐项勾一遍。
 *
 * permissions 存数组而不是一张关系表：权限键的取值范围由代码里的目录收口，
 * 没有「某个组自己发明了一个权限」这种可能，因此不需要外键去约束它。
 * 读取时永远按目录过滤一遍再使用 —— 目录里已经删掉的键不会因为留在 jsonb 里复活。
 */
export const permissionGroups = pgTable(
  "permission_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 32 }).notNull(),
    name: varchar("name", { length: 32 }).notNull(),
    description: varchar("description", { length: 200 }),
    permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
    /**
     * 内置组 = 原来的四个角色。
     *
     * 内置组的权限照样可以改，但它不能被删除、标识不能改：users.role 仍然
     * 存着「这个人是哪一档」，删掉对应那行会让一整档人瞬间失去全部权限。
     */
    isBuiltin: boolean("is_builtin").notNull().default(false),
    /**
     * 这个组绑定到哪一档角色，null 表示纯自定义组。
     *
     * 一个用户的主组 = users.role 对应的那一行；附加组走 permission_group_members。
     * 最终权限是两者的并集，再加上单独授予的条目。
     */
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

/**
 * 邀请码。
 *
 * 为什么要有 max_uses / used_count 这两个计数，而不是一人一码：
 * 管理员发码时想的是「给三个人」，不是「生成三张纸」。
 * 计数放在码上，核销时用一条带条件的 update 原子占用，
 * 而不是先读后写 —— 先读后写会让两个人同时注册时都通过检查、把 1 次用成 2 次。
 */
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

/**
 * 谁用哪条码进来。
 *
 * 单独一张表而不是在 users 上记一列：一个账号只会有一次「来源邀请」，
 * 但这条事实属于「这条码被谁用了」，从码那一侧查更顺（审计、追问来源都从码发起）。
 */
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
/**
 * 上传的文件。
 *
 * provider 只有 local 一种实现，但仍然是一列：换成对象存储时，判断「这个文件在哪」
 * 必须能从数据里读出来，而不是靠部署时的环境变量猜 —— 猜错就是整站图片全丢。
 * key 是磁盘上的相对路径（按日期分目录），filename 是用户原文件名，只用于下载时回填。
 */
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
/**
 * 一次性令牌：找回密码、验证邮箱。
 *
 * 库里存的是 sha256(token)，不是 token 本身 —— 明文只在那一封邮件里出现过一次。
 * 拿到数据库的人不能直接拿来改别人的密码；这跟会话表存明文 id 是两件事：
 * 会话 id 每次请求都要查，令牌一生只核销一次，算一次哈希的成本可以忽略。
 *
 * 两种用途共用一张表：它们的形状完全一样（谁、什么时候过期、用过没有），
 * 分开只会让签发与核销的代码抄两遍。kind 是枚举而不是自由字符串，
 * 否则写错一个字母的令牌就成了永远没人核销的垃圾行。
 */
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

/**
 * 待确认的新邮箱。
 *
 * 改邮箱与改密码不同：地址写错就把账号永久锁在门外。所以新地址先存这里，
 * 等本人点了发往新地址的链接，才写回 users.email —— 这一步同时证明了
 * 「这个地址存在」和「这个人控制它」。
 *
 * 令牌只存哈希，理由与 auth_tokens 相同。一个用户同时只保留一条待确认记录，
 * 重复发起就地覆盖：换地址时旧链接必须立刻失效。
 */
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

/**
 * 第三方登录绑定。
 *
 * provider + providerAccountId 是上游的稳定标识（GitHub 的数字 id、OIDC 的
 * iss + sub）。不拿邮箱做绑定键：上游邮箱可以改、可以不验证，甚至可以让
 * 两个不同的上游账号报同一个地址，用它当键等于把账号合并的权限交给别人。
 *
 * email 列只作排障留痕，不参与任何判断 —— 权威邮箱永远是 users.email。
 */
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

/**
 * 通行密钥（WebAuthn 凭据）。
 *
 * credentialId 是浏览器生成的凭据 id，登录时用它反查用户 —— 所以必须唯一，
 * 也必须建索引：这是登录路径上唯一一次查询。
 *
 * publicKey 存的是 COSE 公钥的 base64url，不是 PEM：简单、无解析歧义，
 * 校验时直接喂给 @simplewebauthn/server。
 *
 * counter 用来发现被克隆的认证器。同步型通行密钥（iCloud 钥匙串、Google
 * 密码管理器）永远报 0，此时计数器校验必须放行，否则它们全都登不进来。
 */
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

/**
 * 进行中的 WebAuthn 挑战。
 *
 * 挑战必须服务端记住并在用完后作废，否则同一个断言可以重放。它跟会话一样
 * 是短命的（几分钟），但绝不能像 state 那样塞进 cookie：无用户名登录时
 * 浏览器里还没有任何身份，挑战与「它是发给谁的」这层关系必须留在服务端。
 *
 * userId 可空：无用户名登录发起时还不知道是谁，认证明文里带着 credential id，
 * 核销挑战的同时再按凭据反查用户。
 */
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

/**
 * ============ 积分账本 ============
 *
 * 三张表，学的是「一切变动都留一条流水」：
 *   currencies  有哪些货币、精度、启用状态
 *   accounts    谁有多少（余额与累计收支分开记）
 *   transactions 每一笔怎么发生的
 *
 * 余额不单独存在别处，也不靠流水实时求和：读的时候求和在流水上百万行以后
 * 会变成全表扫描，而余额是每个人每次打开钱包都要读的东西。代价是两处必须
 * 在同一事务里写 —— 见 currency/service.ts 的 grant / spend。
 */

/**
 * 货币定义。
 *
 * code 是主键式的身份（'points'、'gold'），业务代码只认它；
 * 后台可以改名字与符号，改 code 等于换一种货币，一律不允许。
 */
export const currencies = pgTable(
  "currencies",
  {
    code: varchar("code", { length: 20 }).primaryKey(),
    name: varchar("name", { length: 50 }).notNull(),
    /** 展示用的符号，为空时前端只显示数字。 */
    symbol: varchar("symbol", { length: 10 }),
    /**
     * 只支持整数。积分不是钱，不做小数 —— 一旦允许 0.5 分，
     * 每一处「够不够」的比较都要处理浮点误差，而收益是零。
     */
    isActive: boolean("is_active").notNull().default(true),
    /** 新用户注册即有的初始余额。 */
    initialBalance: integer("initial_balance").notNull().default(0),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("currencies_position_idx").on(table.position)],
);

/**
 * 账户。一个用户一种货币一行，没有账户 = 余额 0。
 *
 * totalEarned / totalSpent 是累计值，与 balance 在同一事务里更新：
 * 只算 balance 的话，「这个人一共赚了多少」就永远算不出来（花掉的已经不在余额里）。
 */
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

/**
 * 流水。只追加，不修改，不删除。
 *
 * referenceType + referenceId 记录「这笔钱是因为哪件事发生的」：
 * 一条回复被点赞、一次签到、一笔打赏。带它才能回溯，也才能做去重 ——
 * 「同一层被同一个人反复点赞再加分」这种 bug 只能靠它挡住。
 */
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

/**
 * 每日签到。
 *
 * lastDay 存的是「哪一天签的」（YYYY-MM-DD），不是时间戳：
 * 判断「今天签过没有」要按日期比，存时间戳就得在每处调用点各算一次当天零点，
 * 而「今天」属于哪个时区又是个设置项。存好算好的日期，比较就是字符串相等。
 */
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

/**
 * 打赏记录。
 *
 * 与流水是两件事：流水记「我的钱少了 N」，打赏记「这 N 分给了哪一层」。
 * 楼层被删时打赏记录跟着删（钱不退），而流水留着 —— 流水是账，不该被内容删除改写。
 */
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

/**
 * 积分等级档位。
 *
 * 与信任等级是两套东西，各管一边：
 *   信任等级（users.trust_level）决定「能做什么」—— 0–3，代码里算出来的
 *   积分等级（这张表）决定「看起来多资深」—— 展示与权益，后台可配
 * 两者不互相阻塞：删档位不会收回任何权限，涨积分也不会解锁发帖。
 *
 * 门槛用「累计获得」而不是「当前余额」：花钱不该让人掉级。
 */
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

/**
 * 信任等级的规则：每个等级一行，条件组放在 JSON 里。
 *
 * 不做三张表（等级 / 组 / 条件）是有意的：规则只在后台整份编辑，
 * 没有「按条件查询」的需求，拆成三张表只会让读写都要拼装。
 * 代价是没法用 SQL 直接查「哪些等级要求读满 30 分钟」——
 * 这种需求不存在，真出现时一次全读再在内存里筛就够了（规则只有个位数）。
 */
export const trustRules = pgTable(
  "trust_rules",
  {
    level: integer("level").primaryKey(),
    name: varchar("name", { length: 24 }).notNull(),
    /** [{ conditions: [{ type, value }] }]，组内 AND、组间 OR。 */
    groups: jsonb("groups").notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
);

/**
 * 谁读过哪个主题。
 *
 * 一行 = 一个人 + 一个主题，同一主题反复看只更新时长，不新增行：
 * 这张表是信任等级的条件数据源，不是访问日志 ——
 * 记成流水的话，一个热门主题一天就能压出几十万行，而条件只关心「读过多少篇」。
 *
 * seconds 取「最长的那次停留」，不是累加：刷新页面会重新计一次时长，
 * 累加等于把「多刷几次」变成一条可刷的升级路径。
 */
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
    firstReadAt: timestamp("first_read_at", { withTimezone: true }).notNull().defaultNow(),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.threadId] }),
    index("thread_reads_user_idx").on(table.userId),
  ],
);

export type TrustRuleRow = typeof trustRules.$inferSelect;
export type ThreadReadRow = typeof threadReads.$inferSelect;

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
export type TitleRow = typeof titles.$inferSelect;
export type NewTitleRow = typeof titles.$inferInsert;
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
