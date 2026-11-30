import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/client.ts";
import { achievements, quests, trustRules } from "../../db/schema.ts";
import { notFound } from "../../lib/errors.ts";
import { currentUser } from "../../lib/session.ts";
import { assertAdminPrivilege } from "../admin/privileges.ts";
import { requireUser } from "../auth/routes.ts";
import {
  claimQuest,
  getProgressionMatrix,
  getProgressionOverview,
  getUserPublicAchievements,
  listAdminProgression,
  saveMatrixGroups,
  togglePinAchievement,
  type MatrixGroup,
} from "./service.ts";

const questSchema = z.object({
  slug: z.string().trim().min(2).max(40).regex(/^[a-z0-9-]+$/),
  title: z.string().trim().min(1).max(80),
  period: z.enum(["daily", "weekly"]),
  metric: z.enum(["check_in", "reply_post", "give_like", "read_thread", "create_thread", "receive_like"]),
  target: z.number().int().min(1).max(10000),
  rewardPoints: z.number().int().min(0).max(10000),
  actionHref: z.string().trim().min(1).max(120).default("/"),
  actionLabel: z.string().trim().min(1).max(24).default("去看看"),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(0),
});

const achievementSchema = z.object({
  slug: z.string().trim().min(2).max(40).regex(/^[a-z0-9-]+$/),
  title: z.string().trim().min(1).max(60),
  description: z.string().trim().min(1).max(160),
  category: z.enum(["post", "interact", "streak", "rare"]),
  tier: z.enum(["bronze", "silver", "gold"]),
  metric: z.enum(["thread_count", "post_count", "received_likes", "read_thread_count", "account_age_days", "trust_level"]),
  target: z.number().int().min(1).max(100000),
  rewardPoints: z.number().int().min(0).max(10000),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(0),
});

const matrixSchema = z.object({
  levelDescriptions: z.array(z.object({ level: z.number().int(), description: z.string().max(120) })).optional(),
  groups: z.array(
    z.object({
      id: z.string().min(1).max(40),
      title: z.string().min(1).max(40),
      rows: z.array(
        z.object({
          id: z.string().min(1).max(40),
          label: z.string().min(1).max(60),
          hint: z.string().max(100).optional(),
          cells: z.record(z.string(), z.string().max(40)),
          highlightFrom: z.number().int().optional(),
        }),
      ),
    }),
  ),
});

export async function progressionRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/progression/matrix", async (request) => {
    const viewer = await currentUser(request);
    return getProgressionMatrix(viewer);
  });

  app.get("/api/progression/overview", async (request) => {
    const user = await requireUser(request);
    return getProgressionOverview(user);
  });

  app.post<{ Params: { id: string } }>("/api/progression/quests/:id/claim", async (request) => {
    const user = await requireUser(request);
    return claimQuest(user, request.params.id);
  });

  app.put<{ Params: { id: string }; Body: { pinned?: boolean } }>(
    "/api/progression/achievements/:id/pin",
    async (request) => {
      const user = await requireUser(request);
      const pinned = Boolean(request.body?.pinned);
      return togglePinAchievement(user, request.params.id, pinned);
    },
  );

  app.get<{ Params: { handle: string } }>("/api/users/:handle/achievements", async (request) => {
    return getUserPublicAchievements(request.params.handle);
  });

  /* ---------- 后台管理（admin:users） ---------- */

  app.get("/api/admin/progression", async (request) => {
    const actor = await requireUser(request);
    await assertAdminPrivilege(actor, "admin:users");
    return listAdminProgression();
  });

  app.post("/api/admin/progression/quests", async (request, reply) => {
    const actor = await requireUser(request);
    await assertAdminPrivilege(actor, "admin:users");
    const input = questSchema.parse(request.body);
    const [created] = await db.insert(quests).values(input).returning();
    return reply.status(201).send({ quest: created });
  });

  app.patch<{ Params: { id: string } }>("/api/admin/progression/quests/:id", async (request) => {
    const actor = await requireUser(request);
    await assertAdminPrivilege(actor, "admin:users");
    const input = questSchema.partial().parse(request.body);
    const [updated] = await db.update(quests).set(input).where(eq(quests.id, request.params.id)).returning();
    if (!updated) throw notFound("任务不存在");
    return { quest: updated };
  });

  app.delete<{ Params: { id: string } }>("/api/admin/progression/quests/:id", async (request, reply) => {
    const actor = await requireUser(request);
    await assertAdminPrivilege(actor, "admin:users");
    await db.delete(quests).where(eq(quests.id, request.params.id));
    return reply.status(204).send();
  });

  app.post("/api/admin/progression/achievements", async (request, reply) => {
    const actor = await requireUser(request);
    await assertAdminPrivilege(actor, "admin:users");
    const input = achievementSchema.parse(request.body);
    const [created] = await db.insert(achievements).values(input).returning();
    return reply.status(201).send({ achievement: created });
  });

  app.patch<{ Params: { id: string } }>("/api/admin/progression/achievements/:id", async (request) => {
    const actor = await requireUser(request);
    await assertAdminPrivilege(actor, "admin:users");
    const input = achievementSchema.partial().parse(request.body);
    const [updated] = await db
      .update(achievements)
      .set(input)
      .where(eq(achievements.id, request.params.id))
      .returning();
    if (!updated) throw notFound("成就不存在");
    return { achievement: updated };
  });

  app.delete<{ Params: { id: string } }>("/api/admin/progression/achievements/:id", async (request, reply) => {
    const actor = await requireUser(request);
    await assertAdminPrivilege(actor, "admin:users");
    await db.delete(achievements).where(eq(achievements.id, request.params.id));
    return reply.status(204).send();
  });

  app.put("/api/admin/progression/matrix", async (request) => {
    const actor = await requireUser(request);
    await assertAdminPrivilege(actor, "admin:users");
    const input = matrixSchema.parse(request.body);
    if (input.levelDescriptions) {
      for (const item of input.levelDescriptions) {
        await db
          .update(trustRules)
          .set({ description: item.description, updatedAt: new Date() })
          .where(eq(trustRules.level, item.level));
      }
    }
    const groups = await saveMatrixGroups(input.groups as MatrixGroup[]);
    return { groups };
  });
}
