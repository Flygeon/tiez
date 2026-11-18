import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth/routes.ts";
import { findThreadForWrite } from "../post/repo.ts";
import { notFound } from "../../lib/errors.ts";
import {
  getNotifications,
  getSubscription,
  getSubscriptions,
  getUnreadCount,
  putSubscription,
  readAllNotifications,
  readNotifications,
} from "./service.ts";

const readSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) });
const subSchema = z.object({
  mode: z.enum(["watching", "tracking", "normal", "muted"]),
});

export async function notifyRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { filter?: string; cursor?: string; limit?: string } }>(
    "/api/notifications",
    async (request) => {
      const user = await requireUser(request);
      return getNotifications(user, request.query);
    },
  );

  app.get("/api/notifications/unread-count", async (request) => {
    const user = await requireUser(request);
    return getUnreadCount(user);
  });

  app.post("/api/notifications/read", async (request) => {
    const user = await requireUser(request);
    const input = readSchema.parse(request.body);
    return readNotifications(user, input.ids);
  });

  app.post("/api/notifications/read-all", async (request) => {
    const user = await requireUser(request);
    return readAllNotifications(user);
  });

  app.get("/api/subscriptions", async (request) => {
    const user = await requireUser(request);
    return getSubscriptions(user);
  });

  app.get<{ Params: { id: string } }>("/api/threads/:id/subscription", async (request) => {
    const user = await requireUser(request);
    return getSubscription(user, request.params.id);
  });

  app.put<{ Params: { id: string } }>("/api/threads/:id/subscription", async (request) => {
    const user = await requireUser(request);
    const input = subSchema.parse(request.body);
    const thread = await findThreadForWrite(request.params.id);
    if (!thread) throw notFound("主题不存在");
    return putSubscription(user, request.params.id, input.mode);
  });
}
