import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth/routes.ts";
import { getBoardMetrics, getOverview, getSeries, recomputeDay } from "./service.ts";

/** 度量端点全部要求维护者权限（在 service 里判），不提供公开统计版本 */
export async function metricsRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { range?: string } }>("/api/metrics/overview", async (request) => {
    const user = await requireUser(request);
    return getOverview(user, request.query);
  });

  app.get<{ Querystring: { metric?: string; range?: string } }>(
    "/api/metrics/series",
    async (request) => {
      const user = await requireUser(request);
      return getSeries(user, request.query);
    },
  );

  app.get<{ Querystring: { range?: string } }>("/api/metrics/boards", async (request) => {
    const user = await requireUser(request);
    return getBoardMetrics(user, request.query);
  });

  /** 重算某一天。幂等：可以反复调，用来修数据。 */
  app.post<{ Body: { day?: string } }>("/api/metrics/recompute", async (request) => {
    const user = await requireUser(request);
    const day = request.body?.day ?? "";
    return recomputeDay(user, day);
  });
}