import type { FastifyInstance } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { lotteryEntries, threads, users } from "../../db/schema.ts";
import { conflict, forbidden, notFound } from "../../lib/errors.ts";
import { requireWritableUser } from "../auth/routes.ts";
import { getTrustLevelLimits } from "../user/trust.ts";
import { resolveThreadId } from "../thread/repo.ts";

export interface LotteryWinner {
  handle: string;
  displayName: string;
}

export interface LotteryPayload {
  prize: string;
  winnerCount: number;
  entryCount: number;
  joined: boolean;
  drawnAt: string | null;
  winners: LotteryWinner[];
  canDraw: boolean;
}

export async function getLotteryPayload(
  thread: {
    id: string;
    kind: string;
    authorId: string;
    lotteryPrize: string | null;
    lotteryWinnerCount: number;
    lotteryWinners: unknown;
    lotteryDrawnAt: Date | null;
  },
  viewerId: string | null,
): Promise<LotteryPayload | null> {
  if (thread.kind !== "lottery" || !thread.lotteryPrize) return null;

  const [countRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(lotteryEntries)
    .where(eq(lotteryEntries.threadId, thread.id));

  let joined = false;
  if (viewerId) {
    const mine = await db
      .select({ userId: lotteryEntries.userId })
      .from(lotteryEntries)
      .where(and(eq(lotteryEntries.threadId, thread.id), eq(lotteryEntries.userId, viewerId)))
      .limit(1);
    joined = mine.length > 0;
  }

  const winners = Array.isArray(thread.lotteryWinners)
    ? (thread.lotteryWinners as LotteryWinner[])
    : [];

  return {
    prize: thread.lotteryPrize,
    winnerCount: thread.lotteryWinnerCount,
    entryCount: Number(countRow?.total ?? 0),
    joined,
    drawnAt: thread.lotteryDrawnAt ? thread.lotteryDrawnAt.toISOString() : null,
    winners,
    canDraw: viewerId !== null && viewerId === thread.authorId && thread.lotteryDrawnAt === null,
  };
}

export async function lotteryRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Params: { id: string } }>("/api/threads/:id/lottery/join", async (request, reply) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("抽奖帖不存在");
    const user = await requireWritableUser(request, reply);
    const limits = await getTrustLevelLimits(user.trustLevel);
    if (!limits.canJoinLottery) {
      throw forbidden("当前信任等级还不能参与抽奖");
    }

    const [thread] = await db
      .select({
        id: threads.id,
        kind: threads.kind,
        status: threads.status,
        authorId: threads.authorId,
        deletedAt: threads.deletedAt,
        lotteryDrawnAt: threads.lotteryDrawnAt,
      })
      .from(threads)
      .where(eq(threads.id, threadId))
      .limit(1);

    if (!thread || thread.deletedAt !== null || thread.kind !== "lottery") {
      throw notFound("抽奖帖不存在");
    }
    if (thread.status !== "open") throw conflict("主题已锁定或归档，不能再参与抽奖");
    if (thread.lotteryDrawnAt !== null) throw conflict("抽奖已经开奖了");
    if (thread.authorId === user.id) throw conflict("发帖人不能参与自己的抽奖");

    await db
      .insert(lotteryEntries)
      .values({ threadId: thread.id, userId: user.id })
      .onConflictDoNothing();

    return { joined: true };
  });

  app.post<{ Params: { id: string } }>("/api/threads/:id/lottery/draw", async (request, reply) => {
    const threadId = await resolveThreadId(request.params.id);
    if (!threadId) throw notFound("抽奖帖不存在");
    const user = await requireWritableUser(request, reply);

    const [thread] = await db
      .select({
        id: threads.id,
        kind: threads.kind,
        authorId: threads.authorId,
        deletedAt: threads.deletedAt,
        lotteryWinnerCount: threads.lotteryWinnerCount,
        lotteryDrawnAt: threads.lotteryDrawnAt,
      })
      .from(threads)
      .where(eq(threads.id, threadId))
      .limit(1);

    if (!thread || thread.deletedAt !== null || thread.kind !== "lottery") {
      throw notFound("抽奖帖不存在");
    }
    if (thread.authorId !== user.id) {
      throw forbidden("只有发帖人自己可以开奖");
    }
    if (thread.lotteryDrawnAt !== null) {
      throw conflict("已经开过奖了");
    }

    const entries = await db
      .select({
        handle: users.handle,
        displayName: users.displayName,
      })
      .from(lotteryEntries)
      .innerJoin(users, eq(lotteryEntries.userId, users.id))
      .where(eq(lotteryEntries.threadId, thread.id))
      .orderBy(desc(lotteryEntries.createdAt));

    if (entries.length === 0) {
      throw conflict("还没有人参与抽奖，暂时无法开奖");
    }

    // Fisher-Yates 洗牌随机抽取
    const pool = [...entries];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    }
    const winners = pool.slice(0, Math.min(thread.lotteryWinnerCount, pool.length));
    const drawnAt = new Date();

    await db
      .update(threads)
      .set({ lotteryWinners: winners, lotteryDrawnAt: drawnAt })
      .where(eq(threads.id, thread.id));

    return { drawnAt: drawnAt.toISOString(), winners };
  });
}
