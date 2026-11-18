import type { FastifyInstance, FastifyReply } from "fastify";
import { db } from "../../db/client.ts";
import { boards, posts, threads, users } from "../../db/schema.ts";
import { eq, sql, and } from "drizzle-orm";
import { notFound } from "../../lib/errors.ts";
import { getThreads } from "../thread/service.ts";
import { findThreadById, listPostsByThread, listTagsForThreads } from "../thread/repo.ts";
import { getPublicConfig } from "../settings/service.ts";
import { publicRateLimit } from "../settings/limits.ts";

/**
 * 公开只读接口。
 *
 * 三条必须守住的规则：
 *   1. **只读**。没有写接口，也就没有需要保管的凭据。
 *   2. **只返回白名单字段**。这里刻意不复用内部 service 的完整返回类型 ——
 *      内部响应里带 email、role、trustLevel，那些不该出现在公开出口。
 *   3. **必须限流**。公开端点等于开放扫描入口，每个端点自己声明限额。
 */

/**
 * 公开端点的限流参数。
 *
 * 具体次数来自站点设置（后台可改），默认 60 次/分钟/IP 是
 * 「正常读者够用、脚本扫不动」的量级；详情页按基准的一半走，
 * 因为它的查询最重（要连楼层）。
 */
const LIMIT_DEFAULT = publicRateLimit();
const LIMIT_DETAIL = publicRateLimit(0.5);

/**
 * 公开响应统一加缓存头。
 *
 * 让 CDN 与浏览器都能缓存 60 秒：论坛内容的秒级新鲜度不重要，
 * 而公开接口最容易被爬，缓存是唯一能真正减轻数据库压力的手段。
 */
function cacheable(reply: FastifyReply, seconds = 60): void {
  reply.header("Cache-Control", `public, max-age=${seconds}`);
}

export async function publicRoutes(app: FastifyInstance): Promise<void> {
  /**
   * 站点配置。
   *
   * 给的是页面渲染真正要用的那几项：站点名、描述、地址、关键词、
   * Logo 与 favicon、页脚（已清洗）、注册方式。email 之类永远不在这里。
   * 缓存 30 秒比其它公开接口短 —— 改完站点名却要等一分钟才生效是会被投诉的。
   */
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
        /**
         * 子查询里必须写 fully-qualified 的列名。
         *
         * 直接写 boards.id 会被 Drizzle 展开成裸的 "id"，而子查询里 threads 表
         * 也有 id 列 —— Postgres 会把它解析成 threads.id，于是比较变成
         *   threads.board_id = threads.id
         * 结果恒为假、计数全是 0。实测生成的 SQL 就是：
         *   ... where threads.board_id = "id" and ...
         * 写成 boards."id" 才不会歧义。
         */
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

  /**
   * 主题详情。
   *
   * **只返回 state = visible 的楼层**：被隐藏的楼层在公开出口里必须消失，
   * 而不是「返回空正文」。内部接口保留空正文是为了让楼层号不留洞，
   * 但对外连洞都不该暴露。
   */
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
}