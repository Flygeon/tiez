import { sql } from "drizzle-orm";
import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./schema.ts";

/** 积分商店商品：后台自定义，effect 决定购买后的业务效果 */
export const shopItems = pgTable(
  "shop_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 40 }).notNull(),
    title: varchar("title", { length: 60 }).notNull(),
    description: varchar("description", { length: 160 }).notNull().default(""),
    price: integer("price").notNull(),
    currencyCode: varchar("currency_code", { length: 20 }),
    effect: varchar("effect", { length: 24 }).notNull().default("thread_highlight"),
    durationDays: integer("duration_days").notNull().default(3),
    codePrefix: varchar("code_prefix", { length: 12 }).notNull().default("TIEZ"),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("shop_items_slug_lower_idx").on(sql`lower(${table.slug})`)],
);

/** 浏览器推送订阅（Web Push）：一台设备一行，endpoint 失效（404/410）时删除 */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("push_subscriptions_endpoint_idx").on(table.endpoint),
    index("push_subscriptions_user_idx").on(table.userId),
  ],
);

/** 商店兑换码：买下「兑换码」类商品时生成，外部兑换站凭接口密钥核销 */
export const redemptionCodes = pgTable(
  "redemption_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => shopItems.id, { onDelete: "restrict" }),
    buyerId: uuid("buyer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 明文码：它本身就是凭据，谁拿到都能核销，不绑设备 */
    code: varchar("code", { length: 40 }).notNull(),
    status: varchar("status", { length: 12 }).notNull().default("issued"),
    note: varchar("note", { length: 200 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("redemption_codes_code_idx").on(table.code),
    index("redemption_codes_buyer_idx").on(table.buyerId, table.createdAt),
  ],
);
