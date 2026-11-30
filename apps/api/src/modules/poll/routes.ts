import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth/routes.ts";
import { notFound, validationFailed } from "../../lib/errors.ts";
import { resolveThreadId } from "../thread/repo.ts";
import { castVote } from "./service.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 投票路由。权限与「是不是投票帖」的判定都在 service 里。 */
export async function pollRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Params: { id: string }; Body: { optionId?: string } }>(
    "/api/threads/:id/vote",
    async (request) => {
      const threadId = await resolveThreadId(request.params.id);
      if (!threadId) throw notFound("主题不存在");
      const user = await requireUser(request);
      const raw = request.body?.optionId;
      const optionId = typeof raw === "string" ? raw.trim() : "";
      if (!UUID_RE.test(optionId)) throw validationFailed("optionId 不是合法的 UUID");
      return castVote(user, threadId, optionId);
    },
  );
}