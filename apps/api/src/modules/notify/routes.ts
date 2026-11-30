import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { NotifyPrefKind, NotifyPrefsResponse } from "@tiez/shared";
import { db } from "../../db/client.ts";
import { users } from "../../db/schema.ts";
import { requireUser } from "../auth/routes.ts";
import { findThreadForWrite } from "../post/repo.ts";
import { resolveThreadId } from "../thread/repo.ts";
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
/** 与 @tiez/shared 的 NotifyPrefKind 一一对应；satisfies 保证两边不漂移 */
const PREF_KINDS = [
  "reply",
  "mention",
  "thread_post",
  "badge",
  "reward",
  "follow",
  "watched",
] as const satisfies readonly NotifyPrefKind[];
const prefsSchema = z.object({
  prefs: z.partialRecord(z.enum(PREF_KINDS), z.boolean()),
});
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

  /** 按类型开关站内通知（推送跟着站内走）；管理类通知不可关 */
  app.get("/api/notifications/prefs", async (request) => {
    const user = await requireUser(request);
    const rows = await db
      .select({ prefs: users.notifyPrefs })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1);
    return { prefs: rows[0]?.prefs ?? {} } satisfies NotifyPrefsResponse;
  });

  app.put("/api/notifications/prefs", async (request) => {
    const user = await requireUser(request);
    const input = prefsSchema.parse(request.body);
    await db.update(users).set({ notifyPrefs: input.prefs }).where(eq(users.id, user.id));
    return { prefs: input.prefs } satisfies NotifyPrefsResponse;
  });

  app.get("/api/subscriptions", async (request) => {
    const user = await requireUser(request);
    return getSubscriptions(user);
  });

  app.get<{ Params: { id: string } }>("/api/threads/:id/subscription", async (request) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("主题不存在");
    const user = await requireUser(request);
    return getSubscription(user, threadId);
  });

  app.put<{ Params: { id: string } }>("/api/threads/:id/subscription", async (request) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("主题不存在");
    const user = await requireUser(request);
    const input = subSchema.parse(request.body);
    const thread = await findThreadForWrite(threadId);
    if (!thread) throw notFound("主题不存在");
    return putSubscription(user, threadId, input.mode);
  });
}
