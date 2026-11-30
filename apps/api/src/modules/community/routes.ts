import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, lt, sql } from "drizzle-orm";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { db } from "../../db/client.ts";
import {
  achievements,
  follows,
  invitationCodes,
  posts,
  reactions,
  redemptionCodes,
  shopItems,
  threads,
  userAchievements,
  users,
} from "../../db/schema.ts";
import { forbidden, notFound, validationFailed } from "../../lib/errors.ts";
import { assertAdminPrivilege } from "../admin/privileges.ts";
import { writeAudit } from "../moderation/repo.ts";
import { insertInvitation } from "../invitations/repo.ts";
import { generateInvitationCode } from "../invitations/service.ts";
import { requireUser } from "../auth/routes.ts";
import { findActiveCurrency } from "../currency/repo.ts";
import { resolveDefaultCurrency, spend } from "../currency/service.ts";
import { getSettings } from "../settings/service.ts";
import type {
  ActivityResponse,
  LeaderboardResponse,
  ShopCodeItem,
  ShopEffect,
  ShopItem,
  ShopPurchaseResponse,
  ShopResponse,
} from "@tiez/shared";

/** 社区玩法：关注动态流、排行榜、积分商店；响应形状按 @tiez/shared 校验 */

const FEED_LIMIT = 30;

const RANGES = { week: 7, month: 30, all: 0 } as const;
type LeaderboardRange = keyof typeof RANGES;

const shopSchema = z.object({
  itemId: z.string().uuid(),
  threadId: z.string().uuid().optional(),
});

const SHOP_EFFECTS = ["thread_highlight", "redemption_code", "invitation_code"] as const;

/** 库里的字符串收口成已知效果；未知值一律按主题高亮处理并打日志由后台修正 */
function effectOf(raw: string): ShopEffect {
  return (SHOP_EFFECTS as readonly string[]).includes(raw) ? (raw as ShopEffect) : "thread_highlight";
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** 兑换码：前缀 + 4 组 4 位，去掉易混的 0/O/1/I */
function makeCode(prefix: string): string {
  const clean = (prefix.toUpperCase().replace(/[^A-Z0-9]/g, "") || "TIEZ").slice(0, 8);
  const groups: string[] = [];
  for (let g = 0; g < 4; g += 1) {
    let chunk = "";
    for (let i = 0; i < 4; i += 1) {
      chunk += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    }
    groups.push(chunk);
  }
  return `${clean}-${groups.join("-")}`;
}

const shopItemBase = {
  title: z.string().trim().min(1, "名称不能为空").max(60),
  description: z.string().trim().max(160).default(""),
  price: z.number().int().min(1).max(1_000_000),
  currencyCode: z.string().trim().max(20).nullish(),
  durationDays: z.number().int().min(1).max(365).default(3),
  codePrefix: z.string().trim().max(12).default("TIEZ"),
  effect: z.enum(SHOP_EFFECTS).default("thread_highlight"),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
};
const shopItemSchema = z.object({
  ...shopItemBase,
  slug: z
    .string()
    .trim()
    .min(1, "标识不能为空")
    .max(40)
    .regex(/^[a-z0-9_-]+$/, "标识只能用小写字母、数字、下划线和连字符"),
});
const shopItemPatchSchema = z.object({ ...shopItemBase, title: shopItemBase.title.optional() }).partial();

export async function communityRoutes(app: FastifyInstance): Promise<void> {
  /** 关注的人的发帖、回复与解锁的成就，按时间混排；before 是上一页最后一条的时间 */
  app.get<{ Querystring: { before?: string } }>("/api/activity", async (request) => {
    const user = await requireUser(request);
    const before = request.query.before ? new Date(request.query.before) : null;
    if (before && Number.isNaN(before.getTime())) throw validationFailed("before 不是合法时间");

    const followed = sql`(select ${follows.followeeId} from ${follows} where ${follows.followerId} = ${user.id})`;
    const [postRows, achievementRows] = await Promise.all([
      db
        .select({
          id: posts.id,
          floor: posts.floor,
          excerpt: sql<string>`left(${posts.bodyText}, 160)`,
          createdAt: posts.createdAt,
          threadNumber: threads.number,
          threadTitle: threads.title,
          handle: users.handle,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
        })
        .from(posts)
        .innerJoin(threads, eq(threads.id, posts.threadId))
        .innerJoin(users, eq(users.id, posts.authorId))
        .where(
          and(
            sql`${posts.authorId} in ${followed}`,
            sql`${posts.state} = 'visible'`,
            sql`${threads.deletedAt} is null`,
            sql`${threads.status} <> 'archived'`,
            sql`${threads.minTrustLevel} <= ${user.trustLevel}`,
            before ? lt(posts.createdAt, before) : undefined,
          ),
        )
        .orderBy(desc(posts.createdAt))
        .limit(FEED_LIMIT),
      db
        .select({
          id: achievements.id,
          title: achievements.title,
          createdAt: userAchievements.unlockedAt,
          handle: users.handle,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
        })
        .from(userAchievements)
        .innerJoin(achievements, eq(achievements.id, userAchievements.achievementId))
        .innerJoin(users, eq(users.id, userAchievements.userId))
        .where(
          and(
            sql`${userAchievements.userId} in ${followed}`,
            before ? lt(userAchievements.unlockedAt, before) : undefined,
          ),
        )
        .orderBy(desc(userAchievements.unlockedAt))
        .limit(FEED_LIMIT),
    ]);

    const items = [
      ...postRows.map((row) => ({
        type: row.floor === 1 ? ("thread" as const) : ("reply" as const),
        id: row.id,
        createdAt: row.createdAt,
        actor: { handle: row.handle, displayName: row.displayName, avatarUrl: row.avatarUrl },
        thread: { number: row.threadNumber, title: row.threadTitle },
        floor: row.floor,
        excerpt: row.excerpt,
        achievement: null,
      })),
      ...achievementRows.map((row) => ({
        type: "achievement" as const,
        id: `${row.handle}:${row.id}`,
        createdAt: row.createdAt,
        actor: { handle: row.handle, displayName: row.displayName, avatarUrl: row.avatarUrl },
        thread: null,
        floor: null,
        excerpt: null,
        achievement: { title: row.title },
      })),
    ]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, FEED_LIMIT);

    const last = items[items.length - 1];
    return {
      items: items.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })),
      nextBefore: items.length === FEED_LIMIT && last ? last.createdAt.toISOString() : null,
    } satisfies ActivityResponse;
  });

  /** 排行榜：发帖（主题+回复）、获赞两项，按周/月/总计 */
  app.get<{ Querystring: { range?: string } }>("/api/leaderboard", async (request) => {
    const range: LeaderboardRange =
      request.query.range === "month" || request.query.range === "all" ? request.query.range : "week";
    const days = RANGES[range];
    const since = days > 0 ? new Date(Date.now() - days * 86_400_000) : new Date(0);

    const [postLeaders, likeLeaders] = await Promise.all([
      db
        .select({
          handle: users.handle,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
          value: sql<number>`count(*)::int`,
        })
        .from(posts)
        .innerJoin(users, eq(users.id, posts.authorId))
        .where(
          and(
            sql`${posts.state} = 'visible'`,
            sql`${posts.createdAt} >= ${since}`,
            sql`${users.status} = 'active'`,
          ),
        )
        .groupBy(users.id)
        .orderBy(desc(sql`count(*)`))
        .limit(10),
      db
        .select({
          handle: users.handle,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
          value: sql<number>`count(*)::int`,
        })
        .from(reactions)
        .innerJoin(posts, eq(posts.id, reactions.postId))
        .innerJoin(users, eq(users.id, posts.authorId))
        .where(
          and(
            sql`${reactions.createdAt} >= ${since}`,
            sql`${reactions.userId} <> ${posts.authorId}`,
            sql`${users.status} = 'active'`,
          ),
        )
        .groupBy(users.id)
        .orderBy(desc(sql`count(*)`))
        .limit(10),
    ]);
    return { range, posts: postLeaders, likes: likeLeaders } satisfies LeaderboardResponse;
  });

  /** 商店目录：商品由后台自定义，只返回启用中的 */
  app.get("/api/shop", async () => {
    const [currency, items] = await Promise.all([
      resolveDefaultCurrency(),
      db.select().from(shopItems).where(eq(shopItems.isActive, true)).orderBy(asc(shopItems.sortOrder), asc(shopItems.createdAt)),
    ]);
    return {
      currency,
      items: items.map(toShopItem),
    } satisfies ShopResponse;
  });

  /**
   * 购买：按商品的 effect 分发。
   * - thread_highlight：给自己的主题挂高亮，已在高亮期内顺延
   * - redemption_code：生成一枚兑换码，外部兑换站凭密钥核销
   * - invitation_code：生成一枚一次性邀请码
   */
  app.post("/api/shop/purchase", async (request) => {
    const user = await requireUser(request);
    const input = shopSchema.parse(request.body);
    const settings = await getSettings();
    if (!settings.currencyEnabled) throw forbidden("积分功能未开启");

    const [item] = await db
      .select()
      .from(shopItems)
      .where(and(eq(shopItems.id, input.itemId), eq(shopItems.isActive, true)))
      .limit(1);
    if (!item) throw notFound("商品不存在或已下架");
    const effect = effectOf(item.effect);

    // 作用于主题的效果必须先校验主题，免得扣了钱才发现买错
    let thread: { id: string; highlightUntil: Date | null } | null = null;
    if (effect === "thread_highlight") {
      if (!input.threadId) throw validationFailed("这个商品要先选一个主题");
      const [row] = await db
        .select({ id: threads.id, authorId: threads.authorId, highlightUntil: threads.highlightUntil })
        .from(threads)
        .where(and(eq(threads.id, input.threadId), sql`${threads.deletedAt} is null`))
        .limit(1);
      if (!row) throw notFound("主题不存在");
      if (row.authorId !== user.id) throw forbidden("只能给自己的主题使用这个商品");
      thread = row;
    }

    const currency = item.currencyCode
      ? await findActiveCurrency(item.currencyCode)
      : await resolveDefaultCurrency();
    if (!currency) throw validationFailed("商品配置的货币已停用");

    const balance = await spend({
      userId: user.id,
      currencyCode: currency.code,
      amount: item.price,
      type: "shop_purchase",
      referenceType: "shop_item",
      referenceId: item.id,
      description: item.title,
    });
    if (balance < 0) throw validationFailed(`${currency.name}不足`);

    if (effect === "thread_highlight" && thread) {
      const base = thread.highlightUntil && thread.highlightUntil > new Date() ? thread.highlightUntil : new Date();
      const until = new Date(base.getTime() + item.durationDays * 86_400_000);
      await db.update(threads).set({ highlightUntil: until }).where(eq(threads.id, thread.id));
      return {
        balance,
        effect,
        highlightUntil: until.toISOString(),
        code: null,
      } satisfies ShopPurchaseResponse;
    }

    if (effect === "redemption_code") {
      const code = makeCode(item.codePrefix);
      await db.insert(redemptionCodes).values({ itemId: item.id, buyerId: user.id, code });
      return { balance, effect, highlightUntil: null, code } satisfies ShopPurchaseResponse;
    }

    // invitation_code：与后台发的邀请码同一张表，一次有效、90 天过期
    const code = generateInvitationCode();
    await insertInvitation({
      code,
      note: `商店购买：${item.title}`,
      createdBy: user.id,
      createdByHandle: user.handle,
      maxUses: 1,
      expiresAt: new Date(Date.now() + 90 * 86_400_000),
    });
    return { balance, effect, highlightUntil: null, code } satisfies ShopPurchaseResponse;
  });

  /** 我买到的码：兑换码与邀请码统一列出，倒序 */
  app.get("/api/shop/codes", async (request) => {
    const user = await requireUser(request);
    const [redemptions, invitations] = await Promise.all([
      db
        .select({
          id: redemptionCodes.id,
          code: redemptionCodes.code,
          status: redemptionCodes.status,
          itemTitle: shopItems.title,
          createdAt: redemptionCodes.createdAt,
          redeemedAt: redemptionCodes.redeemedAt,
        })
        .from(redemptionCodes)
        .innerJoin(shopItems, eq(shopItems.id, redemptionCodes.itemId))
        .where(eq(redemptionCodes.buyerId, user.id))
        .orderBy(desc(redemptionCodes.createdAt))
        .limit(50),
      db
        .select({
          id: invitationCodes.id,
          code: invitationCodes.code,
          usedCount: invitationCodes.usedCount,
          note: invitationCodes.note,
          revokedAt: invitationCodes.revokedAt,
          createdAt: invitationCodes.createdAt,
        })
        .from(invitationCodes)
        .where(and(eq(invitationCodes.createdBy, user.id), sql`${invitationCodes.note} like '商店购买：%'`))
        .orderBy(desc(invitationCodes.createdAt))
        .limit(50),
    ]);

    const items: ShopCodeItem[] = [
      ...redemptions.map((row) => ({
        id: row.id,
        code: row.code,
        status:
          row.status === "redeemed" ? ("redeemed" as const) : row.status === "revoked" ? ("revoked" as const) : ("issued" as const),
        itemTitle: row.itemTitle,
        effect: "redemption_code" as const,
        createdAt: row.createdAt.toISOString(),
        redeemedAt: row.redeemedAt ? row.redeemedAt.toISOString() : null,
      })),
      ...invitations.map((row) => ({
        id: row.id,
        code: row.code,
        status: row.revokedAt
          ? ("revoked" as const)
          : row.usedCount > 0
            ? ("redeemed" as const)
            : ("issued" as const),
        itemTitle: row.note?.replace(/^商店购买：/, "") || "邀请码",
        effect: "invitation_code" as const,
        createdAt: row.createdAt.toISOString(),
        redeemedAt: null,
      })),
    ].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

    return { codes: items };
  });

  /**
   * 外部兑换站核销：请求头 X-Redeem-Key 必须等于站点设置里的兑换接口密钥。
   * 不带密钥未配置时一律拒绝；核销是幂等之外的——已核销的码返回 409。
   */
  app.post<{ Body: { code?: string } }>("/api/redeem", async (request, reply) => {
    const settings = await getSettings();
    const key = request.headers["x-redeem-key"];
    if (!settings.shopRedeemApiKey) throw forbidden("站点未配置兑换接口密钥");
    if (
      typeof key !== "string" ||
      !timingSafeEqual(Buffer.from(key), Buffer.from(settings.shopRedeemApiKey))
    ) {
      throw forbidden("兑换接口密钥不正确");
    }
    const code = (request.body?.code ?? "").trim();
    if (!code) throw validationFailed("缺少兑换码", [{ field: "code", message: "不能为空" }]);

    const [row] = await db
      .select({
        id: redemptionCodes.id,
        status: redemptionCodes.status,
        itemSlug: shopItems.slug,
        itemTitle: shopItems.title,
        handle: users.handle,
        displayName: users.displayName,
      })
      .from(redemptionCodes)
      .innerJoin(shopItems, eq(shopItems.id, redemptionCodes.itemId))
      .innerJoin(users, eq(users.id, redemptionCodes.buyerId))
      .where(eq(redemptionCodes.code, code))
      .limit(1);
    if (!row) return reply.status(404).send({ error: { code: "not_found", message: "兑换码不存在" } });
    if (row.status !== "issued") {
      return reply.status(409).send({ error: { code: "conflict", message: "这个兑换码已经用过了" } });
    }
    await db
      .update(redemptionCodes)
      .set({ status: "redeemed", redeemedAt: new Date() })
      .where(and(eq(redemptionCodes.id, row.id), eq(redemptionCodes.status, "issued")));
    return {
      code,
      item: { slug: row.itemSlug, title: row.itemTitle },
      user: { handle: row.handle, displayName: row.displayName },
      redeemedAt: new Date().toISOString(),
    };
  });

  /* ---------- 后台：商品增删改 ---------- */

  app.get("/api/admin/shop/items", async (request) => {
    const user = await requireUser(request);
    await assertAdminPrivilege(user, "admin:settings");
    const rows = await db
      .select()
      .from(shopItems)
      .orderBy(asc(shopItems.sortOrder), asc(shopItems.createdAt));
    return { items: rows.map(toShopItem) };
  });

  app.post("/api/admin/shop/items", async (request, reply) => {
    const user = await requireUser(request);
    await assertAdminPrivilege(user, "admin:settings");
    const input = shopItemSchema.parse(request.body);
    const [row] = await db.insert(shopItems).values(input).returning();
    if (!row) throw validationFailed("创建失败");
    await writeAudit({
      actorId: user.id,
      action: "admin.shop.create",
      targetType: "shop_item",
      targetId: row.id,
      after: toShopItem(row),
    });
    return reply.status(201).send(toShopItem(row));
  });

  app.patch<{ Params: { id: string } }>("/api/admin/shop/items/:id", async (request) => {
    const user = await requireUser(request);
    await assertAdminPrivilege(user, "admin:settings");
    const input = shopItemPatchSchema.parse(request.body);
    if (Object.keys(input).length === 0) throw validationFailed("没有要修改的字段");
    const [row] = await db.update(shopItems).set(input).where(eq(shopItems.id, request.params.id)).returning();
    if (!row) throw notFound("商品不存在");
    await writeAudit({
      actorId: user.id,
      action: "admin.shop.update",
      targetType: "shop_item",
      targetId: row.id,
      after: toShopItem(row),
    });
    return toShopItem(row);
  });

  app.delete<{ Params: { id: string } }>("/api/admin/shop/items/:id", async (request, reply) => {
    const user = await requireUser(request);
    await assertAdminPrivilege(user, "admin:settings");
    const [row] = await db.delete(shopItems).where(eq(shopItems.id, request.params.id)).returning();
    if (!row) throw notFound("商品不存在");
    await writeAudit({
      actorId: user.id,
      action: "admin.shop.delete",
      targetType: "shop_item",
      targetId: row.id,
      before: toShopItem(row),
    });
    return reply.status(204).send();
  });
}

type ShopItemRow = typeof shopItems.$inferSelect;

function toShopItem(row: ShopItemRow): ShopItem {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    price: row.price,
    currencyCode: row.currencyCode,
    // 目前只有一种效果；新增效果时这里与购买分支、前端文案一起改
    effect: effectOf(row.effect),
    durationDays: row.durationDays,
    codePrefix: row.codePrefix,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
  };
}
