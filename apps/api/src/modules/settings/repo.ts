import { inArray, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { siteSettings } from "../../db/schema.ts";
import type { SettingValue } from "./catalog.ts";

/** 站点设置数据访问只做读写：合法性由 catalog 决定，刷新缓存由 service 决定。 */

export async function loadSettings(): Promise<Array<{ key: string; value: SettingValue }>> {
  const rows = await db
    .select({ key: siteSettings.key, value: siteSettings.value })
    .from(siteSettings);
  return rows.map((row) => ({ key: row.key, value: row.value as SettingValue }));
}

/** 清除敏感设置用删除而不是写空串：空串会被 loadMerged 当成真实值。 */
export async function deleteSettings(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await db.delete(siteSettings).where(inArray(siteSettings.key, keys));
}

/** upsert 用一条 insert ... on conflict do update，逐条写会留下半新半旧。 */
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
