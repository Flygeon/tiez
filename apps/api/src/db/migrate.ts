import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, closeDb, pingDb, pool } from "./client.ts";

/** 迁移幂等：drizzle 用 __drizzle_migrations 表跳过已应用的迁移，可每次部署都跑 */
async function main() {
  if (!(await pingDb())) {
    console.error("✗ 数据库连不上，迁移中止。检查 apps/api/.env 里的 DATABASE_URL。");
    await closeDb();
    process.exit(1);
  }

  /** pg_trgm 必须在迁移前装好：gin_trgm_ops 索引依赖它，扩展属实例级能力放在 drizzle 之外 */
  console.log("→ 检查数据库扩展…");
  await pool.query("create extension if not exists pg_trgm");

  console.log("→ 正在应用迁移…");
  await migrate(db, { migrationsFolder: new URL("./migrations", import.meta.url).pathname });
  console.log("✓ 迁移完成");

  await closeDb();
}

main().catch(async (error) => {
  console.error("✗ 迁移失败：", error);
  await closeDb();
  process.exit(1);
});
