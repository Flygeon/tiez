import type { FastifyInstance } from "fastify";
import { runSearch, runSuggest } from "./service.ts";

export async function searchRoutes(app: FastifyInstance): Promise<void> {
  app.get<{
    Querystring: {
      q?: string;
      board?: string;
      tag?: string;
      sort?: string;
      author?: string;
      range?: string;
      solved?: string;
      cursor?: string;
      limit?: string;
    };
  }>("/api/search", async (request) => runSearch(request.query));

  app.get<{ Querystring: { q?: string } }>("/api/search/suggest", async (request) =>
    runSuggest(request.query.q ?? ""),
  );
}
