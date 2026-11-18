import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth/routes.ts";
import { currentUser } from "../../lib/session.ts";
import { findUserByHandleAnyStatus } from "../messages/repo.ts";
import {
  checkIn,
  getLevel,
  getPostRewards,
  getTransactions,
  getWallet,
  listActiveCurrencies,
  rewardPost,
} from "./service.ts";

/**
 * 钱包、签到、打赏。
 *
 * 全部挂在 /api/currency 下：这一组是「用户自己的账」，与管理员的全站视图分开，
 * 后者在 /api/admin/currency。分开的好处是权限前缀可以整段登记，
 * 不用担心某个新加的端点漏掉 admin 校验。
 */

const rewardSchema = z.object({
  amount: z.number().int().min(1, "打赏金额必须是正整数").max(1_000_000),
  message: z.string().trim().max(100, "留言最多 100 个字符").optional().nullable(),
});

const transactionsQuery = z.object({
  currencyCode: z.string().trim().max(20).optional(),
  type: z.string().trim().max(32).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export async function currencyRoutes(app: FastifyInstance): Promise<void> {
  /**
   * 钱包：余额、各货币、签到状态。
   *
   * 未登录也能读一份「空钱包」：前端拿它判断积分功能开没开，
   * 否则登录页与钱包页要各自再问一次配置。
   */
  app.get("/api/currency/wallet", async (request) => {
    const user = await currentUser(request);
    if (!user) {
      const currencies = await listActiveCurrencies();
      return {
        currencyEnabled: currencies.length > 0,
        currencies,
        balances: [],
        checkIn: { enabled: false, todayDone: false, streak: 0, totalDays: 0, nextAmount: 0, base: 0, streakBonus: 0 },
      };
    }
    return getWallet(user);
  });

  app.get("/api/currency/currencies", async () => ({ currencies: await listActiveCurrencies() }));

  app.get<{ Querystring: { currencyCode?: string; type?: string; limit?: string; offset?: string } }>(
    "/api/currency/transactions",
    async (request) => {
      const user = await requireUser(request);
      const query = transactionsQuery.parse(request.query);
      return getTransactions({ ...query, userId: user.id });
    },
  );

  app.post("/api/currency/check-in", async (request) => {
    const user = await requireUser(request);
    return checkIn(user);
  });

  /**
   * 某人的积分等级。
   *
   * 公开：个人主页与帖子作者卡片都要显示等级，未登录也要能看到。
   * 用 handle 而不是 uuid —— 公开接口里出现内部 id 只会让前端多一次映射。
   */
  app.get<{ Params: { handle: string } }>("/api/currency/levels/:handle", async (request) => {
    const row = await findUserByHandleAnyStatus(request.params.handle);
    // 已注销的账号不给等级：主页本来也打不开，这里跟着返回空。
    if (!row || row.status === "deleted") return { level: null };
    return { level: await getLevel(row.id) };
  });

  app.get<{ Params: { id: string } }>("/api/posts/:id/rewards", async (request) => ({
    rewards: await getPostRewards(request.params.id),
  }));

  app.post<{ Params: { id: string } }>("/api/posts/:id/reward", async (request, reply) => {
    const user = await requireUser(request);
    const input = rewardSchema.parse(request.body);
    const result = await rewardPost(user, request.params.id, input.amount, input.message ?? null);
    return reply.status(201).send(result);
  });
}
