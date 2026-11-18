import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { env } from "../env.ts";
import * as schema from "./schema.ts";

/**
 * 一个进程一个连接池。pool 的 size 取决于进程并发，这里给 10 是开发期的保守值：
 * 每条请求都是一次短查询，不是长事务；真正的瓶颈会在 pg 侧，不在 pool 大小。
 */
const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

export const db = drizzle(pool, { schema });

export async function closeDb(): Promise<void> {
  await pool.end();
}

/** 给健康检查用的探活，不经过 ORM。 */
export async function pingDb(): Promise<boolean> {
  try {
    await pool.query("select 1");
    return true;
  } catch {
    return false;
  }
}

export { pool };
