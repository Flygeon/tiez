import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth/routes.ts";
import { currentUser } from "../../lib/session.ts";
import {
  deleteEntry,
  getEntries,
  getEntry,
  getEntryBacklinks,
  getEntryRevisions,
  patchEntry,
  postEntry,
} from "./service.ts";

const bodySchema = z.object({
  slug: z.string().trim().min(2).max(120),
  title: z.string().trim().min(2, "标题至少 2 个字符").max(200),
  bodyHtml: z.string().trim().min(1, "正文不能为空").max(120_000),
  status: z.enum(["draft", "published"]).optional(),
  sourceThreadIds: z.array(z.string().uuid()).max(50).optional(),
});

const patchSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  bodyHtml: z.string().trim().min(1).max(120_000).optional(),
  status: z.enum(["draft", "published"]).optional(),
  sourceThreadIds: z.array(z.string().uuid()).max(50).optional(),
});

export async function entryRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { cursor?: string; limit?: string } }>("/api/entries", async (request) =>
    getEntries(request.query),
  );

  /**
   * 详情。
   *
   * 未登录也能读：条目是社区的共同资产。viewer 只影响 canEdit。
   */
  app.get<{ Params: { slug: string } }>("/api/entries/:slug", async (request) => {
    const viewer = await currentUser(request);
    return getEntry(request.params.slug, viewer);
  });

  app.get<{ Params: { slug: string } }>("/api/entries/:slug/revisions", async (request) =>
    getEntryRevisions(request.params.slug),
  );

  app.get<{ Params: { slug: string } }>("/api/entries/:slug/backlinks", async (request) =>
    getEntryBacklinks(request.params.slug),
  );

  app.post("/api/entries", async (request, reply) => {
    const user = await requireUser(request);
    const input = bodySchema.parse(request.body);
    const created = await postEntry(user, input);
    return reply.status(201).send(created);
  });

  app.patch<{ Params: { slug: string } }>("/api/entries/:slug", async (request) => {
    const user = await requireUser(request);
    const input = patchSchema.parse(request.body);
    return patchEntry(user, request.params.slug, input);
  });

  app.delete<{ Params: { slug: string } }>("/api/entries/:slug", async (request, reply) => {
    const user = await requireUser(request);
    await deleteEntry(user, request.params.slug);
    return reply.status(204).send();
  });
}