import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { env } from "../../env.ts";
import type { SessionUser } from "../../lib/session.ts";

/** 浏览量口径为「一个访客 + 一个主题只算一次」，计数与去重须在同一条语句完成。 */

/** 访客指纹：登录用户用 id，游客用 IP+UA 的 HMAC（密钥 SESSION_SECRET）。 */
export function viewerKeyFor(
  user: SessionUser | null,
  ip: string | null,
  userAgent: string | null,
): string {
  if (user) return `u:${user.id}`;
  const digest = createHmac("sha256", env.SESSION_SECRET)
    .update(`${ip ?? ""}|${userAgent ?? ""}`)
    .digest("hex")
    .slice(0, 32);
  return `g:${digest}`;
}

/** 记一次浏览并返回当前浏览量；一个 CTE 完成确认主题、去重插入与计数，重复浏览 +0。 */
export async function recordThreadView(
  threadId: string,
  viewerKey: string,
): Promise<{ viewCount: number } | null> {
  const result = await db.execute(sql`
    with target as (
      select id from threads where id = ${threadId} and deleted_at is null
    ),
    inserted as (
      insert into thread_views (thread_id, viewer_key)
      select id, ${viewerKey} from target
      on conflict do nothing
      returning thread_id
    )
    update threads
    set view_count = view_count + (select count(*) from inserted)
    where id = ${threadId} and deleted_at is null
    returning view_count
  `);

  const row = (result.rows?.[0] as { view_count?: number | string } | undefined) ?? undefined;
  if (!row || row.view_count === undefined) return null;
  return { viewCount: Number(row.view_count) };
}
