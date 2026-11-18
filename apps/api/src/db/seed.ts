import { sql } from "drizzle-orm";
import { tokenizeForSearch } from "../lib/tokens.ts";
import { closeDb, db, pingDb } from "./client.ts";
import { boards, posts, tags, threadTags, threads, users } from "./schema.ts";

/**
 * 开发用种子数据。可重复执行：每次先清空业务表再灌一遍。
 *
 * 清空用 truncate ... cascade + restart identity，不用 delete：delete 不会递减
 * 自增序列，反复灌种子会让 bigserial 的 id 一路飙到看不出规律。
 *
 * 这里不写 argon2 哈希——种子用户不用于登录，password_hash 填一个不可解析的
 * 占位串，任何登录尝试都会在 verify 阶段失败，而不是意外绕过。
 */
const PLACEHOLDER_PASSWORD = "!seed-no-login";

interface BoardSeed {
  slug: string;
  name: string;
  summary: string;
  position: number;
}

const BOARDS: BoardSeed[] = [
  { slug: "frontend", name: "前端", summary: "框架、构建、状态与渲染", position: 10 },
  { slug: "backend", name: "后端", summary: "服务、数据库、协议与性能", position: 20 },
  { slug: "design", name: "设计", summary: "设计系统、交互与可访问性", position: 30 },
  { slug: "ops", name: "运维", summary: "部署、观测、事故与容量", position: 40 },
];

interface UserSeed {
  handle: string;
  displayName: string;
  role: "member" | "veteran" | "moderator" | "admin";
  trustLevel: number;
  bio: string;
}

const USERS: UserSeed[] = [
  { handle: "linzhiyuan", displayName: "林知远", role: "moderator", trustLevel: 3, bio: "维护者。写前端，也写规格。" },
  { handle: "zhouyan", displayName: "周衍", role: "veteran", trustLevel: 3, bio: "后端。索引与查询计划爱好者。" },
  { handle: "suwan", displayName: "苏晚", role: "veteran", trustLevel: 2, bio: "设计工程。组件的默认值应该少一点。" },
  { handle: "chenmo", displayName: "陈默", role: "member", trustLevel: 2, bio: "工具链。能生成的东西不手写。" },
  { handle: "hean", displayName: "何岸", role: "member", trustLevel: 1, bio: "在读。正在补数据库。" },
  { handle: "jianglin", displayName: "江临", role: "member", trustLevel: 1, bio: "后端实习。喜欢刨根问底。" },
  { handle: "gunan", displayName: "顾南", role: "member", trustLevel: 0, bio: "刚注册。" },
  { handle: "bailu", displayName: "白鹭", role: "member", trustLevel: 0, bio: "产品。偶尔写文档。" },
];

interface TagSeed {
  slug: string;
  name: string;
}

const TAGS: TagSeed[] = [
  { slug: "frontend", name: "前端" },
  { slug: "state", name: "状态管理" },
  { slug: "refactor", name: "重构" },
  { slug: "postgres", name: "postgres" },
  { slug: "search", name: "检索" },
  { slug: "performance", name: "性能" },
  { slug: "toolchain", name: "工具链" },
  { slug: "typescript", name: "类型系统" },
  { slug: "design-system", name: "设计系统" },
  { slug: "css", name: "css" },
  { slug: "components", name: "组件" },
  { slug: "incident", name: "事故" },
  { slug: "deploy", name: "部署" },
];

interface PostSeed {
  author: string;
  body: string;
}

interface ThreadSeed {
  board: string;
  author: string;
  title: string;
  /** 首楼正文（纯文本，不是 Markdown 富文本，种子不需要富格式）。 */
  body: string;
  tags: string[];
  isPinned?: boolean;
  isFeatured?: boolean;
  /** 标记：把第几层（从 1 起，首楼是 1）选为最佳答案。 */
  solvedFloor?: number;
  views: number;
  /** 创建时间相对现在多少小时之前。 */
  hoursAgo: number;
  replies: PostSeed[];
}

const THREADS: ThreadSeed[] = [
  {
    board: "frontend",
    author: "linzhiyuan",
    title: "把表单状态从 Redux 挪回 URL 之后，我们删了 1400 行代码",
    body: "迁移只花了两个下午。真正花时间的是说服自己：这个筛选面板里的每一个状态，本来就该是链接的一部分，而不是 store 里的一个字段。\n\n我先做了一件事：把所有筛选条件列出来，逐个问「刷新之后它还应该存在吗」。答案是存在的那些，全部进 URL；答案是否的那些，才留在内存里。这一问砍掉了七成。",
    tags: ["frontend", "state", "refactor"],
    isFeatured: true,
    solvedFloor: 2,
    views: 1240,
    hoursAgo: 0.7,
    replies: [
      {
        author: "zhouyan",
        body: "你们分享链接的时候，长参数会不会被人手动改坏？我担心的是 URL 成了外部契约之后，任何字段重命名都是破坏性改动。",
      },
      {
        author: "linzhiyuan",
        body: "会，而且是经常。解法是给参数做一次归一化：解析失败的字段直接退回默认值，不抛错也不重定向。用户看到一个少了条件的列表，而不是一个错误页。这一点比什么都重要——URL 是用户能编辑的界面，它必须容忍输入错误。",
      },
      {
        author: "chenmo",
        body: "补充一个我们踩过的坑：把分页游标也放进 URL 之后，浏览器后退会重新请求。如果那个请求带副作用就麻烦了。游标只读倒是没问题。",
      },
    ],
  },
  {
    board: "backend",
    author: "zhouyan",
    title: "Postgres 的 GIN 索引做中文检索，到底值不值",
    body: "两千万行数据，jieba 分词写进 tsvector，查询从 900ms 降到 40ms。代价是写入慢了 3 倍，以及每次改分词词典都要重建索引。\n\n结论先说：如果读写比超过 20:1，值；低于这个数就要重新算。",
    tags: ["postgres", "search", "performance"],
    isFeatured: true,
    views: 3410,
    hoursAgo: 2.1,
    replies: [
      {
        author: "hean",
        body: "为什么不用 zhparser？我记得它分词质量更好。",
      },
      {
        author: "zhouyan",
        body: "zhparser 要在数据库侧编译 C 扩展。这意味着容器镜像要自己构建，CI 要维护一套编译环境，升级 Postgres 大版本时还得重新验证。把分词放到 Node 侧，数据库保持官方镜像，升级不带额外风险。分词质量差的那一点，用 pg_trgm 的模糊匹配补。",
      },
      {
        author: "jianglin",
        body: "重建索引那次，你们停机了吗？",
      },
      {
        author: "zhouyan",
        body: "没有。用 concurrently 建新索引再换名，代价是磁盘要留出双份空间。这个操作在业务低峰跑，两千万行大概 11 分钟。",
      },
    ],
  },
  {
    board: "design",
    author: "suwan",
    title: "为什么我把组件的默认样式全部删掉了",
    body: "默认样式不是中立的。它悄悄决定了所有下游页面长什么样，然后所有人开始用覆盖来对抗它，最后没人知道某个间距是从哪来的。\n\n删掉之后的第一周很难受，所有人都在问「这个间距应该是多少」。第二周开始有人自己去查规范了。第三周，覆盖样式从 400 多处降到 30 多处。",
    tags: ["design-system", "css", "components"],
    isFeatured: true,
    views: 5120,
    hoursAgo: 22,
    replies: [
      {
        author: "linzhiyuan",
        body: "「覆盖样式从 400 多处降到 30 多处」这个数字是怎么统计的？我想知道方法，不只是结果。",
      },
      {
        author: "suwan",
        body: "grep 所有 className 里以 ! 开头或者带 important 的，加上所有单独的 .css 文件里对组件类的改写。粗略但可重复，够用。",
      },
      {
        author: "chenmo",
        body: "这套逻辑和「不给脚本写默认参数」是一样的。默认值一旦存在，就没人会去读调用处的意图了。",
      },
    ],
  },
  {
    board: "ops",
    author: "chenmo",
    title: "线上事故复盘：一次没有回滚的迁移",
    body: "删了一列，以为没人用。上线 40 分钟后 500 率飙到 12%。回滚失败——因为迁移已经把数据删了。\n\n真正的教训不是「要备份」，是「删除类变更必须分两次发布」：第一次让代码不再读写这一列，观察一个完整发布周期，第二次才真的删。",
    tags: ["incident", "deploy"],
    views: 2890,
    hoursAgo: 5,
    replies: [
      {
        author: "zhouyan",
        body: "同意，而且第一次发布要加告警：只要有任何一个查询还引用这一列，就应该在日志里显式记一笔。",
      },
      {
        author: "bailu",
        body: "产品侧能不能也提前知道？我们那次是用户先发现的。",
      },
      {
        author: "chenmo",
        body: "这次之后我们在发布清单里加了一条：任何涉及数据删除的变更，必须在群里提前一天说明影响面。不是流程洁癖，是让非工程同事也有机会说「等等，那个字段运营在用」。",
      },
    ],
  },
  {
    board: "frontend",
    author: "hean",
    title: "React 19 的 useOptimistic 在真实项目里的三个坑",
    body: "文档里的例子都太干净了。真实项目里我遇到的三个问题：错误回滚之后列表顺序会跳；同一个 key 并发两次乐观更新会互相覆盖；以及在 Suspense 边界外使用时不会有任何警告，只是安静地不生效。",
    tags: ["frontend", "state"],
    views: 1650,
    hoursAgo: 9,
    replies: [
      {
        author: "linzhiyuan",
        body: "第二个坑我们也遇到过。最后的做法是给乐观更新带上一个本地序号，服务端返回时按序号丢弃过期的响应。",
      },
    ],
  },
  {
    board: "backend",
    author: "jianglin",
    title: "自建搜索还是用 Algolia：三年之后算这笔账",
    body: "三年下来，自建的实际成本大约是 Algolia 报价的 60%，但运维投入是持续的。真正的问题不是钱，是「谁来负责它一直可用」。",
    tags: ["search", "performance"],
    views: 980,
    hoursAgo: 14,
    replies: [
      {
        author: "zhouyan",
        body: "我同意这个问题比价格重要。自建的东西如果只有一个人会修，那它的真实成本是那个人离职的风险。",
      },
      {
        author: "hean",
        body: "那什么规模的团队适合自建？",
      },
    ],
  },
  {
    board: "frontend",
    author: "bailu",
    title: "写给新同事的代码评审清单",
    body: "不写「要写注释」这种。只写能被指认的：这个改动有没有对应的测试？新加的依赖为什么不能用现成的？错误路径有没有人处理？",
    tags: ["refactor", "toolchain"],
    views: 720,
    hoursAgo: 30,
    replies: [],
  },
  {
    board: "ops",
    author: "gunan",
    title: "300 行的小工具，替掉了我们两年的脚本仓库",
    body: "那堆脚本没有一个写过测试，也没有一个知道自己的输入约定是什么。新工具只做一件事：把参数声明成 schema，其余全部生成。",
    tags: ["toolchain", "typescript"],
    views: 880,
    hoursAgo: 1.5,
    replies: [
      {
        author: "chenmo",
        body: "把参数声明成 schema 之后，最容易忽略的是「谁来决定默认值」。我的做法是默认值必须写在调用处，工具本身不给默认值。",
      },
      {
        author: "suwan",
        body: "这跟设计系统删默认样式是同一个道理。",
      },
    ],
  },
];

async function seed(): Promise<void> {
  const reachable = await pingDb();
  if (!reachable) {
    console.error("✗ 数据库连不上，种子中止。检查 apps/api/.env 里的 DATABASE_URL。");
    process.exit(1);
  }

  console.log("→ 清空业务表…");
  await db.execute(
    sql`truncate table thread_tags, tags, posts, threads, boards, sessions, users restart identity cascade`,
  );

  console.log("→ 写入用户…");
  const insertedUsers = await db
    .insert(users)
    .values(
      USERS.map((user) => ({
        handle: user.handle,
        displayName: user.displayName,
        email: `${user.handle}@example.invalid`,
        passwordHash: PLACEHOLDER_PASSWORD,
        role: user.role,
        trustLevel: user.trustLevel,
        bio: user.bio,
      })),
    )
    .returning({ id: users.id, handle: users.handle });

  const userIdByHandle = new Map(insertedUsers.map((row) => [row.handle, row.id]));

  console.log("→ 写入板块…");
  const insertedBoards = await db
    .insert(boards)
    .values(BOARDS)
    .returning({ id: boards.id, slug: boards.slug });

  const boardIdBySlug = new Map(insertedBoards.map((row) => [row.slug, row.id]));

  console.log("→ 写入标签…");
  const insertedTags = await db.insert(tags).values(TAGS).returning({ id: tags.id, slug: tags.slug });
  const tagIdBySlug = new Map(insertedTags.map((row) => [row.slug, row.id]));

  console.log("→ 写入主题与楼层…");
  let threadCount = 0;
  let postCount = 0;

  for (const seedThread of THREADS) {
    const authorId = userIdByHandle.get(seedThread.author);
    const boardId = boardIdBySlug.get(seedThread.board);
    if (!authorId || !boardId) {
      throw new Error(`种子数据引用了不存在的人或板块：${seedThread.author} / ${seedThread.board}`);
    }

    const createdAt = new Date(Date.now() - seedThread.hoursAgo * 3600_000);
    const floors = seedThread.replies.length + 1;

    const [thread] = await db
      .insert(threads)
      .values({
        boardId,
        authorId,
        title: seedThread.title,
        isFeatured: seedThread.isFeatured ?? false,
        isPinned: seedThread.isPinned ?? false,
        postSeq: floors,
        postCount: seedThread.replies.length,
        viewCount: seedThread.views,
        createdAt,
        lastPostedAt: createdAt,
        /**
         * 分词必须和 API 走同一个函数。
         *
         * 生成列 search_vector 只读这两列，种子写空串的话这些主题在检索里
         * 永远不出现——而「种子数据搜不到」这种缺陷在开发期极难被发现，
         * 因为列表页看起来一切正常。
         */
        titleTokens: tokenizeForSearch(seedThread.title),
        bodyTokens: tokenizeForSearch(seedThread.body),
      })
      .returning({ id: threads.id });

    if (!thread) throw new Error("主题插入失败");

    const postRows = [
      {
        threadId: thread.id,
        authorId,
        floor: 1,
        bodyMd: seedThread.body,
        bodyHtml: `<p>${seedThread.body.replaceAll("\n\n", "</p><p>")}</p>`,
        bodyText: seedThread.body,
        createdAt,
      },
      ...seedThread.replies.map((reply, index) => {
        const replyAuthorId = userIdByHandle.get(reply.author);
        if (!replyAuthorId) throw new Error(`回复引用了不存在的人：${reply.author}`);
        return {
          threadId: thread.id,
          authorId: replyAuthorId,
          floor: index + 2,
          bodyMd: reply.body,
          bodyHtml: `<p>${reply.body.replaceAll("\n\n", "</p><p>")}</p>`,
          bodyText: reply.body,
          createdAt: new Date(createdAt.getTime() + (index + 1) * 600_000),
        };
      }),
    ];

    const insertedPosts = await db
      .insert(posts)
      .values(postRows)
      .returning({ id: posts.id, floor: posts.floor });

    if (seedThread.solvedFloor !== undefined) {
      const solved = insertedPosts.find((row) => row.floor === seedThread.solvedFloor);
      if (solved) {
        await db.update(threads).set({ solvedPostId: solved.id }).where(sql`${threads.id} = ${thread.id}`);
      }
    }

    const tagRows = seedThread.tags
      .map((slug) => tagIdBySlug.get(slug))
      .filter((tagId): tagId is string => Boolean(tagId))
      .map((tagId) => ({ threadId: thread.id, tagId }));

    if (tagRows.length > 0) {
      await db.insert(threadTags).values(tagRows);
    }

    threadCount += 1;
    postCount += postRows.length;
  }

  console.log(`✓ 种子完成：${USERS.length} 个用户、${BOARDS.length} 个板块、${TAGS.length} 个标签、${threadCount} 个主题、${postCount} 个楼层`);
}

async function main(): Promise<void> {
  try {
    await seed();
  } catch (error) {
    console.error("✗ 种子失败：", error);
    await closeDb();
    process.exit(1);
  }
  await closeDb();
}

void main();
