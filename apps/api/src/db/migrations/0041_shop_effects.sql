-- 商品效果扩展（2026-11-28）：兑换码效果 + 商品码前缀。
ALTER TABLE "shop_items" ADD COLUMN IF NOT EXISTS "code_prefix" varchar(12) DEFAULT 'TIEZ' NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "redemption_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL REFERENCES "public"."shop_items"("id") ON DELETE restrict,
	"buyer_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"code" varchar(40) NOT NULL,
	"status" varchar(12) DEFAULT 'issued' NOT NULL,
	"note" varchar(200),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"redeemed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "redemption_codes_code_idx" ON "redemption_codes" USING btree ("code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "redemption_codes_buyer_idx" ON "redemption_codes" USING btree ("buyer_id","created_at");
