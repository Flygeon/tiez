-- 邮箱可空：管理员建号时不带邮箱，由本人登录后自行绑定。
ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;--> statement-breakpoint

-- 清掉早期建号时写入的占位地址（域名为 localhost.invalid 的都不是真实邮箱）。
UPDATE "users"
SET "email" = NULL
WHERE "email" IS NOT NULL
	AND lower("email") LIKE '%@localhost.invalid';
