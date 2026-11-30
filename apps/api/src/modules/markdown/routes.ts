import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth/routes.ts";
import { renderMarkdown } from "../../lib/content.ts";
import { validationFailed } from "../../lib/errors.ts";
import { getSettings } from "../settings/service.ts";

/** 编辑器预览：与发帖走完全同一条渲染 + 清洗路径，预览里能看到的才发得出去。 */

const PREVIEW_LIMIT = { max: 30, timeWindow: "1 minute" };

export async function markdownRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/api/markdown/preview",
    { config: { rateLimit: PREVIEW_LIMIT } },
    async (request) => {
      // 未登录不给用：预览接口不该成为匿名用户的免费渲染机。
      await requireUser(request);

      const source = (request.body as { markdown?: unknown } | null)?.markdown;
      if (typeof source !== "string") {
        throw validationFailed("markdown 必须是字符串", [
          { field: "markdown", message: "缺少 Markdown 正文" },
        ]);
      }

      const settings = await getSettings();
      if (source.length > settings.maxPostLength) {
        throw validationFailed("正文太长，预览不了", [
          { field: "markdown", message: "超过站点正文上限" },
        ]);
      }

      return renderMarkdown(source);
    },
  );
}
