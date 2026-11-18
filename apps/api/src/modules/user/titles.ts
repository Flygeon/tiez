import { asc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { titles, users } from "../../db/schema.ts";

/**
 * 头衔。
 *
 * 两个决定：
 *   1. 头衔按统计自动达标，不人工授予。人工授予意味着有人要记得授予，
 *      而「没人记得」是这类功能的常态。
 *   2. 用户可以在已达标的头衔里换一个展示，不能凭空挑一个没够到的。
 *      否则头衔就退化成一个自由填写的昵称字段。
 *
 * 名单缓存 30 秒：它只由后台改，改完会主动失效缓存，不需要更快。
 */
export interface TitleItem {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  minPosts: number;
  minLikes: number;
  minDays: number;
  priority: number;
  isActive: boolean;
}

/** 对外展示只需要这三个字段。 */
export interface UserTitle {
  id: string;
  slug: string;
  name: string;
}

export interface TitleStats {
  postCount: number;
  receivedLikes: number;
  accountAgeDays: number;
}

const CACHE_TTL_MS = 30_000;
let cache: { rows: TitleItem[]; expiresAt: number } | null = null;

export function invalidateTitleCache(): void {
  cache = null;
}

function toTitleItem(row: typeof titles.$inferSelect): TitleItem {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    minPosts: row.minPosts,
    minLikes: row.minLikes,
    minDays: row.minDays,
    priority: row.priority,
    isActive: row.isActive,
  };
}

/** 全量头衔，按优先级从低到高（新人在前，元老在后，读起来像一条成长线）。 */
export async function listTitles(includeInactive = false): Promise<TitleItem[]> {
  if (!includeInactive && cache && cache.expiresAt > Date.now()) return cache.rows;

  const rows = await db
    .select()
    .from(titles)
    .orderBy(asc(titles.priority), asc(titles.minPosts));

  const items = rows.map(toTitleItem);
  if (!includeInactive) cache = { rows: items, expiresAt: Date.now() + CACHE_TTL_MS };
  return items;
}

export async function findTitleById(id: string): Promise<TitleItem | null> {
  const rows = await db.select().from(titles).where(eq(titles.id, id)).limit(1);
  const row = rows[0];
  return row ? toTitleItem(row) : null;
}

export function qualifies(title: TitleItem, stats: TitleStats): boolean {
  return (
    stats.postCount >= title.minPosts &&
    stats.receivedLikes >= title.minLikes &&
    stats.accountAgeDays >= title.minDays
  );
}

/**
 * 选一个头衔。
 *
 * 传了 chosenId 且它仍然达标 → 尊重用户的选择；否则回落到「够得到的里面优先级最高」。
 * 回落而不是保留：头衔的门槛被调高之后，已经不够格的人继续挂着它是名不副实；
 * 但也不清空成空白 —— 他总还是够得到更低的那一档。
 */
export function pickTitle(
  list: TitleItem[],
  stats: TitleStats,
  chosenId: string | null,
): TitleItem | null {
  const chosen = chosenId ? list.find((item) => item.id === chosenId) : null;
  if (chosen && chosen.isActive && qualifies(chosen, stats)) return chosen;

  const eligible = list
    .filter((item) => item.isActive && qualifies(item, stats))
    .sort((a, b) => b.priority - a.priority || b.minPosts - a.minPosts);
  return eligible[0] ?? null;
}

export interface TitleStatsRow extends TitleStats {
  titleId: string | null;
}

/** 算头衔需要的三个统计。与信任等级用的是同一组口径。 */
export async function readTitleStats(userId: string): Promise<TitleStatsRow | null> {
  const rows = await db
    .select({
      postCount: sql<number>`(select count(*)::int from posts where posts.author_id = ${userId} and posts.state = 'visible')`,
      receivedLikes: sql<number>`(select count(*)::int from reactions inner join posts p on p.id = reactions.post_id where p.author_id = ${userId})`,
      accountAgeDays: sql<number>`floor(extract(epoch from (now() - users.created_at)) / 86400)::int`,
      titleId: users.titleId,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  return {
    postCount: Number(row.postCount),
    receivedLikes: Number(row.receivedLikes),
    accountAgeDays: Number(row.accountAgeDays),
    titleId: row.titleId,
  };
}

export interface TitlesForUser {
  current: UserTitle | null;
  /** 当前已经够得到的头衔，按成长顺序排列。 */
  available: TitleItem[];
}

export async function listTitlesForUser(userId: string): Promise<TitlesForUser> {
  const [list, stats] = await Promise.all([listTitles(), readTitleStats(userId)]);
  if (!stats) return { current: null, available: [] };

  const current = pickTitle(list, stats, stats.titleId);
  return {
    current: current ? { id: current.id, slug: current.slug, name: current.name } : null,
    available: list.filter((item) => item.isActive && qualifies(item, stats)),
  };
}

/** 当前该展示哪个头衔（手选优先，失效则回落自动）。给「作者信息」这类只读场景用。 */
export async function resolveUserTitle(userId: string): Promise<UserTitle | null> {
  const stats = await readTitleStats(userId);
  if (!stats) return null;
  const picked = pickTitle(await listTitles(), stats, stats.titleId);
  return picked ? { id: picked.id, slug: picked.slug, name: picked.name } : null;
}

export async function setUserTitle(userId: string, titleId: string | null): Promise<void> {
  await db.update(users).set({ titleId }).where(eq(users.id, userId));
}