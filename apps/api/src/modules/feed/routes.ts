import type { FastifyInstance, FastifyReply } from "fastify";
import { Feed } from "feed";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { boards, threads, users } from "../../db/schema.ts";
import { notFound } from "../../lib/errors.ts";
import { env } from "../../env.ts";
import { getSettings } from "../settings/service.ts";

/**
 * Atom 订阅。
 *
 * **用 feed 库生成，不手写字符串拼接**（准则十三）。
 * XML 里一个没转义的 & 就能让整份 feed 在别人的阅读器里解析失败，
 * 而这类错误只会在别人的客户端里出现 —— 我们自己的页面上看不到。
 * feed 库负责转义、日期格式（RFC 3339）与 atom:link 自引用。
 */

/**
 * 站点基址。feed 里的 link 必须是绝对 URL。
 *
 * 优先用后台填的站点地址：反代、CDN、换域名之后 WEB_ORIGIN 可能还是内网地址，
 * 而站点地址是运维明确写下来的对外地址。没填才退回 WEB_ORIGIN。
 */
function baseUrl(siteUrl: string): string {
  return (siteUrl || env.WEB_ORIGIN).replace(/\/$/, "");
}

interface FeedThread {
  id: string;
  title: string;
  createdAt: Date;
  lastPostedAt: Date;
  authorHandle: string;
  authorDisplayName: string;
  boardName: string;
  excerpt: string;
}

async function recentThreads(boardSlug: string | null, limit = 30): Promise<FeedThread[]> {
  const conditions = [sql`${threads.status} <> 'archived'`, sql`${threads.deletedAt} is null`];
  if (boardSlug) conditions.push(sql`lower(${boards.slug}) = lower(${boardSlug})`);

  const rows = await db
    .select({
      id: threads.id,
      title: threads.title,
      createdAt: threads.createdAt,
      lastPostedAt: threads.lastPostedAt,
      authorHandle: users.handle,
      authorDisplayName: users.displayName,
      boardName: boards.name,
      /** 首楼正文的前 280 字，作为 feed 的 summary。 */
      excerpt: sql<string>`coalesce((select left(p.body_text, 280) from posts p where p.thread_id = ${threads.id} and p.floor = 1 and p.state = 'visible' limit 1), '')`,
    })
    .from(threads)
    .innerJoin(boards, eq(threads.boardId, boards.id))
    .innerJoin(users, eq(threads.authorId, users.id))
    .where(and(...conditions))
    .orderBy(desc(threads.createdAt))
    .limit(limit);

  return rows;
}

function buildFeed(
  rows: FeedThread[],
  options: {
    title: string;
    description: string;
    feedPath: string;
    siteTitle: string;
    base: string;
  },
): string {
  const feed = new Feed({
    id: options.base + options.feedPath,
    title: options.title,
    description: options.description,
    link: options.base + "/",
    language: "zh-CN",
    // 生成器写清楚，方便别人排查「这条 feed 是谁生成的」。
    generator: options.siteTitle,
    copyright: `© ${new Date().getFullYear()} ${options.siteTitle}`,
    updated: rows[0]?.createdAt ?? new Date(),
    feedLinks: {
      atom: options.base + options.feedPath,
    },
  });

  for (const row of rows) {
    const url = options.base + "/t/" + row.id;
    feed.addItem({
      title: row.title,
      id: url,
      link: url,
      description: row.excerpt,
      date: row.createdAt,
      author: [{ name: row.authorDisplayName, link: options.base + "/u/" + row.authorHandle }],
      category: [{ name: row.boardName }],
    });
  }

  return feed.atom1();
}

/** feed 的响应头。XML 必须显式声明 charset，否则阅读器可能按 latin-1 解。 */
function feedHeaders(reply: FastifyReply): void {
  reply.header("Content-Type", "application/atom+xml; charset=utf-8");
  // 5 分钟：feed 只在新主题出现时变化，这个粒度对订阅者完全够用。
  reply.header("Cache-Control", "public, max-age=300");
}

export async function feedRoutes(app: FastifyInstance): Promise<void> {
  app.get("/feed.atom", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (_request, reply) => {
    const settings = await getSettings();
    const rows = await recentThreads(null);
    feedHeaders(reply);
    return reply.send(
      buildFeed(rows, {
        title: settings.siteTitle + " 最新主题",
        description: settings.siteDescription,
        feedPath: "/feed.atom",
        siteTitle: settings.siteTitle,
        base: baseUrl(settings.siteUrl),
      }),
    );
  });

  app.get<{ Params: { slug: string } }>(
    "/b/:slug/feed.atom",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const boardRows = await db
        .select({ name: boards.name })
        .from(boards)
        .where(sql`lower(${boards.slug}) = lower(${request.params.slug})`)
        .limit(1);
      const board = boardRows[0];
      if (!board) throw notFound("板块不存在");

      const settings = await getSettings();
      const rows = await recentThreads(request.params.slug);
      feedHeaders(reply);
      return reply.send(
        buildFeed(rows, {
          title: settings.siteTitle + " · " + board.name,
          description: settings.siteTitle + " " + board.name + "板块的最新主题",
          feedPath: "/b/" + request.params.slug + "/feed.atom",
          siteTitle: settings.siteTitle,
          base: baseUrl(settings.siteUrl),
        }),
      );
    },
  );
}