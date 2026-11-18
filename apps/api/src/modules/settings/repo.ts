import { inArray, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { siteSettings } from "../../db/schema.ts";
import type { SettingValue } from "./catalog.ts";

/**
 * 站点设置的数据访问。只做读写，不做任何校验 ——
 * 「这个值合不合法」由 catalog 决定，「什么时候刷新缓存」由 service 决定。
 */

export async function loadSettings(): Promise<Array<{ key: string; value: SettingValue }>> {
  const rows = await db
    .select({ key: siteSettings.key, value: siteSettings.value })
    .from(siteSettings);
  return rows.map((row) => ({ key: row.key, value: row.value as SettingValue }));
}

/**
 * 批量写入。
 *
 * 用一条 insert ... on conflict do update 而不是「先查再逐条 update」：
 * 逐条写在中途失败时会留下一半新一半旧的设置，而设置之间是有依赖的
 * （最少字数不能大于最多字数）。一条语句要么全成要么全不成。
 */
/**
 * 删掉若干项。
 *
 * 「清除一个敏感设置」用删除而不是写空串：空串会被 loadMerged 当成一个
 * 真实值（它的含义是「管理员明确设成了空」），而我们要的是「回到默认」。
 */
export async function deleteSettings(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await db.delete(siteSettings).where(inArray(siteSettings.key, keys));
}

export async function upsertSettings(
  entries: Array<{ key: string; value: SettingValue }>,
  updatedBy: string | null,
): Promise<void> {
  if (entries.length === 0) return;
  await db
    .insert(siteSettings)
    .values(
      entries.map((entry) => ({
        key: entry.key,
        value: entry.value as never,
        updatedBy,
        updatedAt: new Date(),
      })),
    )
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: {
        value: sql`excluded.value`,
        updatedBy,
        updatedAt: new Date(),
      },
    });
}
