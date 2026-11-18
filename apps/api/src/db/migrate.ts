import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, closeDb, pingDb, pool } from "./client.ts";

/**
 * 迁移是幂等的：drizzle 在库里维护一张 __drizzle_migrations 表，
 * 已经应用过的迁移会被跳过。所以这个脚本可以每次部署都跑。
 */
async function main() {
  if (!(await pingDb())) {
    console.error("✗ 数据库连不上，迁移中止。检查 apps/api/.env 里的 DATABASE_URL。");
    await closeDb();
    process.exit(1);
  }

  /**
   * pg_trgm 必须在迁移之前装好。
   *
   * 迁移里有一条 gin_trgm_ops 的索引，扩展没装的话那条 create index 会直接失败，
   * 而后面的迁移又会因为前面的报错全部中断。extensions 属于实例级能力，
   * 不是 schema 变更，所以放在 drizzle 的迁移之外、手动跑一次 if not exists 最稳。
   */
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
