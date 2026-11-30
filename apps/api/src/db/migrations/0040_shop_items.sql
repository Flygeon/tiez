-- 自定义商店商品（2026-11-28）：价格与天数从站点设置搬进独立的表，后台可增删改。
CREATE TABLE IF NOT EXISTS "shop_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(40) NOT NULL,
	"title" varchar(60) NOT NULL,
	"description" varchar(160) DEFAULT '' NOT NULL,
	"price" integer NOT NULL,
	"currency_code" varchar(20),
	"effect" varchar(24) DEFAULT 'thread_highlight' NOT NULL,
	"duration_days" integer DEFAULT 3 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shop_items_slug_lower_idx" ON "shop_items" USING btree (lower("slug"));
--> statement-breakpoint
-- 沿用原来站点设置里的默认值，避免上线后商店空着
INSERT INTO "shop_items" ("slug", "title", "description", "price", "effect", "duration_days", "sort_order")
SELECT 'thread_highlight',
       '主题高亮卡',
       '',
       coalesce((select (value #>> '{}')::int from site_settings where key = 'currency.shopHighlightPrice'), 50),
       'thread_highlight',
       coalesce((select (value #>> '{}')::int from site_settings where key = 'currency.shopHighlightDays'), 3),
       0
WHERE NOT EXISTS (SELECT 1 FROM "shop_items" WHERE lower("slug") = 'thread_highlight');
--> statement-breakpoint
DELETE FROM "site_settings" WHERE key IN ('currency.shopHighlightPrice', 'currency.shopHighlightDays');
