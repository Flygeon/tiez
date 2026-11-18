-- 积分账本：多币种、账户、流水、签到、打赏、等级档位
CREATE TABLE IF NOT EXISTS "currencies" (
  "code" varchar(20) PRIMARY KEY NOT NULL,
  "name" varchar(50) NOT NULL,
  "symbol" varchar(10),
  "is_active" boolean DEFAULT true NOT NULL,
  "initial_balance" integer DEFAULT 0 NOT NULL,
  "position" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "currencies_position_idx" ON "currencies" ("position");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "currency_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "currency_code" varchar(20) NOT NULL REFERENCES "currencies"("code") ON DELETE cascade,
  "balance" integer DEFAULT 0 NOT NULL,
  "total_earned" integer DEFAULT 0 NOT NULL,
  "total_spent" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "currency_accounts_user_currency_idx" ON "currency_accounts" ("user_id","currency_code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "currency_accounts_currency_idx" ON "currency_accounts" ("currency_code","balance");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "currency_transactions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "currency_code" varchar(20) NOT NULL,
  "amount" integer NOT NULL,
  "balance_after" integer NOT NULL,
  "type" varchar(32) NOT NULL,
  "reference_type" varchar(32),
  "reference_id" varchar(100),
  "related_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "description" varchar(200),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "currency_transactions_user_idx" ON "currency_transactions" ("user_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "currency_transactions_currency_idx" ON "currency_transactions" ("currency_code","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "currency_transactions_type_idx" ON "currency_transactions" ("type","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "currency_transactions_ref_idx" ON "currency_transactions" ("reference_type","reference_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "check_ins" (
  "user_id" uuid PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "last_day" date NOT NULL,
  "streak" integer DEFAULT 1 NOT NULL,
  "total_days" integer DEFAULT 1 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "check_ins_last_day_idx" ON "check_ins" ("last_day");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "post_rewards" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "post_id" uuid NOT NULL REFERENCES "posts"("id") ON DELETE cascade,
  "from_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "to_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "amount" integer NOT NULL,
  "currency_code" varchar(20) NOT NULL,
  "message" varchar(100),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "post_rewards_post_idx" ON "post_rewards" ("post_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "post_rewards_to_user_idx" ON "post_rewards" ("to_user_id","created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "level_tiers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "level" integer NOT NULL,
  "name" varchar(24) NOT NULL,
  "min_earned" integer DEFAULT 0 NOT NULL,
  "color" varchar(16) DEFAULT 'neutral' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "level_tiers_level_idx" ON "level_tiers" ("level");
--> statement-breakpoint
INSERT INTO "currencies" ("code", "name", "symbol", "position", "initial_balance") VALUES ('points', '积分', '分', 0, 0) ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "level_tiers" ("level", "name", "min_earned", "color") VALUES
  (1, '新人', 0, 'neutral'),
  (2, '常客', 100, 'info'),
  (3, '活跃', 500, 'info'),
  (4, '资深', 2000, 'primary'),
  (5, '元老', 8000, 'primary')
ON CONFLICT DO NOTHING;
