import type { FastifyInstance, FastifyReply } from "fastify";
import { db } from "../../db/client.ts";
import { boards, posts, tags, threadTags, threads, users } from "../../db/schema.ts";
import { eq, sql, and, asc, desc, isNull } from "drizzle-orm";
import { notFound } from "../../lib/errors.ts";
import { getThreads } from "../thread/service.ts";
import { findThreadById, listPostsByThread, listTagsForThreads } from "../thread/repo.ts";
import { getPublicConfig } from "../settings/service.ts";
import { publicRateLimit } from "../settings/limits.ts";

/** 公开只读接口：无写接口、只返白名单字段、每个端点自带限流。 */

/** 公开端点限流参数取自站点设置，默认 60 次/分钟/IP，详情页减半。 */
const LIMIT_DEFAULT = publicRateLimit();
const LIMIT_DETAIL = publicRateLimit(0.5);

/** 把 ?limit= 夹到 [1, max]，不信任查询串数字以免一次捞走整表。 */
function clampPublicLimit(raw: string | undefined, fallback: number, max: number): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

/** 公开响应统一加 60 秒缓存头，减轻公开接口被爬带来的数据库压力。 */
function cacheable(reply: FastifyReply, seconds = 60): void {
  reply.header("Cache-Control", `public, max-age=${seconds}`);
}

export async function publicRoutes(app: FastifyInstance): Promise<void> {
  /** 站点配置只给渲染要用的项，绝不带 email；缓存 30 秒让改名尽快生效。 */
  app.get("/api/public/config", { config: { rateLimit: LIMIT_DEFAULT } }, async (_request, reply) => {
    const config = await getPublicConfig();
    cacheable(reply, 30);
    return config;
  });

  /** 板块列表。字段比内部接口少：不带 position（那是内部排序细节）。 */
  app.get("/api/public/boards", { config: { rateLimit: LIMIT_DEFAULT } }, async (_request, reply) => {
    const rows = await db
      .select({
        slug: boards.slug,
        name: boards.name,
        summary: boards.summary,
        /** 子查询列必须写 boards."id"：裸 id 会被解析成 threads.id 让计数恒为 0。 */
        threadCount: sql<number>`(select count(*)::int from threads where threads.board_id = boards."id" and threads.status <> 'archived')`,
      })
      .from(boards)
      .orderBy(boards.position);

    cacheable(reply);
    return { boards: rows };
  });

  /** 主题列表。复用内部 getThreads 的游标分页，但只挑白名单字段。 */
  app.get<{ Querystring: { board?: string; sort?: string; cursor?: string; limit?: string } }>(
    "/api/public/threads",
    { config: { rateLimit: LIMIT_DEFAULT } },
    async (request, reply) => {
      const result = await getThreads({
        board: request.query.board,
        sort: request.query.sort,
        cursor: request.query.cursor,
        limit: request.query.limit,
        // 公开列表只给 all：featured / solved 是站内筛选习惯。
        filter: "all",
      });

      cacheable(reply);
      return {
        threads: result.threads.map((thread) => ({
          id: thread.id,
          title: thread.title,
          board: thread.board,
          author: { handle: thread.author.handle, displayName: thread.author.displayName },
          tags: thread.tags,
          postCount: thread.postCount,
          viewCount: thread.viewCount,
          isSolved: thread.isSolved,
          isFeatured: thread.isFeatured,
          lastPostedAt: thread.lastPostedAt,
          createdAt: thread.createdAt,
        })),
        nextCursor: result.nextCursor,
      };
    },
  );

  /** 主题详情只返回 state = visible 的楼层，被隐藏的楼层对外连空档都不留。 */
  app.get<{ Params: { id: string } }>(
    "/api/public/threads/:id",
    { config: { rateLimit: LIMIT_DETAIL } },
    async (request, reply) => {
      const thread = await findThreadById(request.params.id);
      if (!thread) throw notFound("主题不存在");

      const tagRows = await listTagsForThreads([thread.id]);
      const postRows = await listPostsByThread(thread.id, 20);
      const visible = postRows.filter((post) => post.state === "visible");

      cacheable(reply);
      return {
        thread: {
          id: thread.id,
          title: thread.title,
          board: { slug: thread.boardSlug, name: thread.boardName },
          author: { handle: thread.authorHandle, displayName: thread.authorDisplayName },
          tags: tagRows.map((tag) => ({ slug: tag.slug, name: tag.name })),
          postCount: thread.postCount,
          isSolved: thread.isSolved,
          lastPostedAt: thread.lastPostedAt.toISOString(),
          createdAt: thread.createdAt.toISOString(),
        },
        posts: visible.map((post) => ({
          id: post.id,
          floor: post.floor,
          bodyHtml: post.bodyHtml,
          author: { handle: post.authorHandle, displayName: post.authorDisplayName },
          isThreadAuthor: post.isThreadAuthor,
          createdAt: post.createdAt.toISOString(),
          editedAt: post.editedAt ? post.editedAt.toISOString() : null,
        })),
      };
    },
  );

  /** 总量。给嵌入页脚与外部展示用，不涉任何个人数据。 */
  app.get("/api/public/stats", { config: { rateLimit: LIMIT_DEFAULT } }, async (_request, reply) => {
    const [threadRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(threads)
      .where(sql`${threads.status} <> 'archived'`);
    const [postRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(posts)
      .where(eq(posts.state, "visible"));
    const [userRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.status, "active")));

    cacheable(reply);
    return {
      threads: threadRow?.count ?? 0,
      posts: postRow?.count ?? 0,
      members: userRow?.count ?? 0,
    };
  });

  /**
   * 标签列表。带 ?q= 时按名称或 slug 模糊检索已存在的标签，给发帖页做候选；
   * 不带 q 时仍回最热门的若干项（首页右栏在用）。计数都现算，不读 usage_count：软删主题时那一列不会回减。
   */
  app.get<{ Querystring: { limit?: string; q?: string } }>(
    "/api/public/tags",
    { config: { rateLimit: LIMIT_DEFAULT } },
    async (request, reply) => {
      const keyword = (request.query.q ?? "").trim();
      cacheable(reply);

      if (keyword) {
        const searchLimit = clampPublicLimit(request.query.limit, 8, 20);
        const pattern = "%" + keyword.toLowerCase() + "%";
        const matched = await db
          .select({
            slug: tags.slug,
            name: tags.name,
            threadCount: sql<number>`count(${threads.id})::int`,
          })
          .from(tags)
          .leftJoin(threadTags, eq(threadTags.tagId, tags.id))
          .leftJoin(
            threads,
            and(
              eq(threads.id, threadTags.threadId),
              isNull(threads.deletedAt),
              sql`${threads.status} <> 'archived'`,
            ),
          )
          .where(sql`lower(${tags.name}) like ${pattern} or lower(${tags.slug}) like ${pattern}`)
          .groupBy(tags.id, tags.slug, tags.name)
          .orderBy(desc(sql`count(${threads.id})`), asc(tags.name))
          .limit(searchLimit);

        return { tags: matched };
      }

      const limit = clampPublicLimit(request.query.limit, 12, 30);

      const rows = await db
        .select({
          slug: tags.slug,
          name: tags.name,
          threadCount: sql<number>`count(*)::int`,
        })
        .from(threadTags)
        .innerJoin(tags, eq(threadTags.tagId, tags.id))
        .innerJoin(threads, eq(threadTags.threadId, threads.id))
        .where(and(isNull(threads.deletedAt), sql`${threads.status} <> 'archived'`))
        .groupBy(tags.id, tags.slug, tags.name)
        .orderBy(desc(sql`count(*)`), asc(tags.name))
        .limit(limit);

      cacheable(reply);
      return { tags: rows };
    },
  );

  /** 单个标签，不存在时 404 以区分空标签与地址错；计数同样现算。 */
  app.get<{ Params: { slug: string } }>(
    "/api/public/tags/:slug",
    { config: { rateLimit: LIMIT_DEFAULT } },
    async (request, reply) => {
      const [tag] = await db
        .select({ id: tags.id, slug: tags.slug, name: tags.name })
        .from(tags)
        .where(sql`lower(${tags.slug}) = lower(${request.params.slug})`)
        .limit(1);
      if (!tag) throw notFound("标签不存在");

      const [countRow] = await db
        .select({ threadCount: sql<number>`count(*)::int` })
        .from(threadTags)
        .innerJoin(threads, eq(threadTags.threadId, threads.id))
        .where(
          and(
            eq(threadTags.tagId, tag.id),
            isNull(threads.deletedAt),
            sql`${threads.status} <> 'archived'`,
          ),
        );

      cacheable(reply);
      return { tag: { slug: tag.slug, name: tag.name, threadCount: countRow?.threadCount ?? 0 } };
    },
  );

  /** 活跃成员按近 30 天可见楼层数算，而非 last_seen_at，且仅给三项公开字段。 */
  app.get<{ Querystring: { limit?: string } }>(
    "/api/public/members",
    { config: { rateLimit: LIMIT_DEFAULT } },
    async (request, reply) => {
      const limit = clampPublicLimit(request.query.limit, 8, 20);
      const since = sql`now() - interval '30 days'`;

      const rows = await db
        .select({
          handle: users.handle,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
          postCount: sql<number>`count(*)::int`,
        })
        .from(posts)
        .innerJoin(users, eq(posts.authorId, users.id))
        .where(
          and(
            eq(posts.state, "visible"),
            eq(users.status, "active"),
            sql`${posts.createdAt} >= ${since}`,
          ),
        )
        .groupBy(users.id, users.handle, users.displayName, users.avatarUrl)
        .orderBy(desc(sql`count(*)`), asc(users.displayName))
        .limit(limit);

      cacheable(reply);
      return { members: rows };
    },
  );
}