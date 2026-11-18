import type { FastifyInstance } from "fastify";
import { getBoardBySlug, getBoards } from "./service.ts";

export async function boardRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/boards", async () => {
    const boards = await getBoards();
    return {
      boards: boards.map((board) => ({
        id: board.id,
        slug: board.slug,
        name: board.name,
        summary: board.summary,
        position: board.position,
        threadCount: board.threadCount,
      })),
    };
  });

  app.get<{ Params: { slug: string } }>("/api/boards/:slug", async (request) => {
    const board = await getBoardBySlug(request.params.slug);
    return {
      id: board.id,
      slug: board.slug,
      name: board.name,
      summary: board.summary,
      position: board.position,
      threadCount: board.threadCount,
    };
  });
}
