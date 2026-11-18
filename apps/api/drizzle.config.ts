import { defineConfig } from "drizzle-kit";

/**
 * drizzle-kit 读不到我们 zod 校验过的 env（它自己起进程跑），
 * 所以这里单独读一次 DATABASE_URL；缺了就用和 env.ts 相同的默认值。
 */
export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://tiez:tiez@127.0.0.1:5432/tiez",
  },
  verbose: true,
  strict: true,
});
