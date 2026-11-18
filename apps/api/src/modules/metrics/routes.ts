import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth/routes.ts";
import { getBoardMetrics, getOverview, getSeries, recomputeDay } from "./service.ts";

/**
 * 度量端点。全部要求维护者权限（在 service 里判）。
 *
 * 没有「公开统计」的版本：这些数字里包含沉默率与治理负载，
 * 把它们公开展示会让「某板块没人理」变成公开评价。
 */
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