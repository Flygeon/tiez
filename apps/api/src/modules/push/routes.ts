import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { PushKeyResponse } from "@tiez/shared";
import { requireUser } from "../auth/routes.ts";
import { getSettings } from "../settings/service.ts";
import { pushPublicKey, removePushSubscription, savePushSubscription } from "./service.ts";

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
});

const removeSchema = z.object({ endpoint: z.string().url().max(2000) });


export async function pushRoutes(app: FastifyInstance): Promise<void> {
  /**
   * PWA 清单：站名与图标取站点设置，所以由后端现拼而不是放一份静态文件。
   * sizes 写 any 而不是 192x192：用户上传的 Logo 尺寸不一定正好，写死会让浏览器拒绝这个图标。
   */
  app.get("/manifest.webmanifest", async (_request, reply) => {
    const settings = await getSettings();
    // 图标统一走后端转的 PNG：尺寸写实，安卓/iOS 才肯把它当安装图标
    const hasIcon = Boolean(settings.logoUrl || settings.faviconUrl);
    const icons = hasIcon
      ? [
          { src: "/site-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/site-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/site-icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ]
      : [];
    reply.header("cache-control", "no-cache");
    return reply.type("application/manifest+json; charset=utf-8").send({
      name: settings.siteTitle,
      short_name: settings.siteTitle.slice(0, 12),
      description: settings.siteDescription,
      start_url: "/",
      scope: "/",
      display: "standalone",
      lang: "zh-CN",
      icons,
    });
  });

  /** 前端订阅前要拿 VAPID 公钥；null 表示站点没配推送 */
  app.get("/api/push/key", async () => ({ publicKey: pushPublicKey() }) satisfies PushKeyResponse);

  app.put("/api/push/subscription", async (request, reply) => {
    const user = await requireUser(request);
    const input = subscriptionSchema.parse(request.body);
    await savePushSubscription(user.id, {
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
    });
    return reply.status(204).send();
  });

  app.delete("/api/push/subscription", async (request, reply) => {
    const user = await requireUser(request);
    const input = removeSchema.parse(request.body);
    await removePushSubscription(user.id, input.endpoint);
    return reply.status(204).send();
  });
}
