import type { FastifyInstance, FastifyReply } from "fastify";
import { and, desc, ne, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { boards, threads } from "../../db/schema.ts";
import { env } from "../../env.ts";
import { publicRateLimit } from "../settings/limits.ts";
import { getPublicConfig } from "../settings/service.ts";

/** 这三个可发现性文件必须是真路由，静态文件会把域名焊死且 .well-known 不对外。 */

const LIMIT = publicRateLimit();

/** 这些路径要登录或涉及个人数据，抓下来只有空壳，明确挡掉。 */
const DISALLOWED_PATHS = [
  "/api/",
  "/admin",
  "/moderation",
  "/settings",
  "/notifications",
  "/messages",
  "/wallet",
  "/reset-password",
  "/forgot-password",
];

/** 进程启动时刻即清单的更新时间：内容随进程内的站点设置变化，重启即刷新。 */
const UPDATED_AT = new Date().toISOString();

function cacheable(reply: FastifyReply, seconds = 300): void {
  reply.header("Cache-Control", `public, max-age=${seconds}`);
}

/** 站点根地址：设置里填了就用它，否则用 `WEB_ORIGIN`，去掉结尾斜杠。 */
function baseUrlOf(siteUrl: string): string {
  const raw = siteUrl.trim() === "" ? env.WEB_ORIGIN : siteUrl.trim();
  return raw.replace(/\/+$/, "");
}

function robotsText(): string {
  return [
    "# 公开内容对搜索引擎与 AI 智能体开放；需要登录或涉及个人数据的路径不抓。",
    "User-agent: *",
    "Allow: /",
    ...DISALLOWED_PATHS.map((path) => `Disallow: ${path}`),
    "",
  ].join("\n");
}

/** llms.txt 规范要求 H1 + 摘要 + Markdown 链接列表，裸 URL 不算链接。 */
function llmsText(base: string, title: string, description: string): string {
  const summary = description.trim() === "" ? title : description.trim();
  return [
    `# ${title}`,
    "",
    `> ${summary}：站点有哪些可读页面、公开接口，以及源码位置，供 AI 智能体读取。`,
    "",
    "## 站点",
    `- [首页](${base}/): 主题列表，可按最新/热门排序，按全部/精华/待解决筛选`,
    `- [板块列表](${base}/boards): 全部板块与各自的主题`,
    `- [登录](${base}/login): 密码、第三方登录与通行密钥三种方式`,
    `- [注册](${base}/register): 创建账号`,
    "",
    "## 接口",
    `- [公开配置](${base}/api/public/config): 站名、注册方式、是否要求邮箱验证、可用的第三方登录`,
    `- [公开板块](${base}/api/public/boards): 只读 JSON，字段比站内接口少`,
    "",
    "## 说明",
    "- 匿名可读；发帖、回复、私信、通知、个人设置与管理后台需要登录。",
    `- 抓取范围见 [robots.txt](${base}/robots.txt)，智能体清单见 [ai-catalog.json](${base}/.well-known/ai-catalog.json)。`,
    "",
    "## 项目",
    "- [源码](https://github.com/Flygeon/tiez): MIT，可自托管",
    "- [部署与配置](https://github.com/Flygeon/tiez/blob/main/README.md): 环境变量与后台设置",
    "- [功能规格](https://github.com/Flygeon/tiez/blob/main/spec.md): 权限、积分与信任等级",
    "",
  ].join("\n");
}

/** ARD 1.0 清单字段取自 agentcensus 自发布清单，本站无智能体故 agents/entries 为空。 */
function catalogOf(base: string, title: string): Record<string, unknown> {
  return {
    specVersion: "1.0",
    version: "1.0",
    updated: UPDATED_AT,
    host: {
      identifier: `did:web:${new URL(base).host}`,
      displayName: title,
      documentationUrl: `${base}/llms.txt`,
    },
    publisher: {
      name: title,
      url: base,
      contact: "https://github.com/Flygeon/tiez/issues",
    },
    agents: [],
    entries: [],
  };
}

export async function discoveryRoutes(app: FastifyInstance): Promise<void> {
  app.get("/robots.txt", { config: { rateLimit: LIMIT } }, async (_request, reply) => {
    reply.type("text/plain; charset=utf-8");
    cacheable(reply);
    return robotsText();
  });

  app.get("/llms.txt", { config: { rateLimit: LIMIT } }, async (_request, reply) => {
    const config = await getPublicConfig();
    reply.type("text/plain; charset=utf-8");
    cacheable(reply);
    return llmsText(baseUrlOf(config.siteUrl), config.siteTitle, config.siteDescription);
  });

  const sendCatalog = async (reply: FastifyReply): Promise<Record<string, unknown>> => {
    const config = await getPublicConfig();
    cacheable(reply);
    return catalogOf(baseUrlOf(config.siteUrl), config.siteTitle);
  };

  app.get("/.well-known/ai-catalog.json", { config: { rateLimit: LIMIT } }, async (_request, reply) =>
    sendCatalog(reply),
  );

  app.get("/sitemap.xml", { config: { rateLimit: LIMIT } }, async (_request, reply) => {
    const config = await getPublicConfig();
    const base = baseUrlOf(config.siteUrl);

    const [boardRows, threadRows] = await Promise.all([
      db.select({ slug: boards.slug }).from(boards).orderBy(boards.position),
      db
        .select({ id: threads.id, number: threads.number, lastPostedAt: threads.lastPostedAt })
        .from(threads)
        .where(and(ne(threads.status, "archived"), sql`${threads.deletedAt} is null`))
        .orderBy(desc(threads.lastPostedAt))
        .limit(500),
    ]);

    const escapeXml = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

    const urls: string[] = [
      `<url><loc>${escapeXml(`${base}/`)}</loc></url>`,
      ...boardRows.map((b) => `<url><loc>${escapeXml(`${base}/b/${b.slug}`)}</loc></url>`),
      ...threadRows.map(
        (t) =>
          `<url><loc>${escapeXml(`${base}/t/${t.number}`)}</loc><lastmod>${t.lastPostedAt.toISOString()}</lastmod></url>`,
      ),
    ];

    reply.type("application/xml; charset=utf-8");
    cacheable(reply, 600);
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
  });

  app.get("/ai-catalog.json", { config: { rateLimit: LIMIT } }, async (_request, reply) =>
    sendCatalog(reply),
  );
}
