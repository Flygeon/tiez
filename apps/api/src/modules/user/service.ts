import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { posts, reactions, threads, users } from "../../db/schema.ts";
import { notFound } from "../../lib/errors.ts";

/**
 * 公开的成员资料。
 *
 * 有意不返回 email：成员主页是任何人都能打开的页面，
 * 邮箱只属于账号设置。这一条和公开接口的白名单规则是同一个道理。
 */
export interface PublicProfile {
  handle: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
  role: string;
  trustLevel: number;
  title: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  stats: {
    threads: number;
    posts: number;
    receivedLikes: number;
  };
}

export async function getProfile(handle: string): Promise<PublicProfile> {
  const rows = await db
    .select({
      id: users.id,
      handle: users.handle,
      displayName: users.displayName,
      bio: users.bio,
      avatarUrl: users.avatarUrl,
      role: users.role,
      trustLevel: users.trustLevel,
      title: sql<string | null>`(select name from titles where titles.id = users.title_id)`,
      createdAt: users.createdAt,
      lastSeenAt: users.lastSeenAt,
      status: users.status,
    })
    .from(users)
    .where(sql`lower(${users.handle}) = lower(${handle})`)
    .limit(1);

  const row = rows[0];
  // 已注销/已删除的账号一律当作不存在：保留一个「这个账号已注销」的空页
  // 只会让被注销的人继续被人搜到。
  if (!row || row.status === "deleted") throw notFound("成员不存在");

  const [threadRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(threads)
    .where(
      and(
        eq(threads.authorId, row.id),
        sql`${threads.status} <> ${"archived"}`,
        sql`${threads.deletedAt} is null`,
      ),
    );

  const [postRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(posts)
    .where(and(eq(posts.authorId, row.id), sql`${posts.state} = ${"visible"}`));

  /** 收到的赞：别人给我发的楼层点的赞（自己赞自己不算）。 */
  const [likeRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reactions)
    .innerJoin(posts, eq(reactions.postId, posts.id))
    .where(and(eq(posts.authorId, row.id), sql`${reactions.userId} <> ${row.id}`));

  return {
    handle: row.handle,
    displayName: row.displayName,
    bio: row.bio,
    avatarUrl: row.avatarUrl,
    role: row.role,
    trustLevel: row.trustLevel,
    title: row.title,
    createdAt: row.createdAt.toISOString(),
    lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
    stats: {
      threads: threadRow?.count ?? 0,
      posts: postRow?.count ?? 0,
      receivedLikes: likeRow?.count ?? 0,
    },
  };
}

export interface ProfileThread {
  id: string;
  title: string;
  postCount: number;
  isSolved: boolean;
  lastPostedAt: string;
}

export async function getProfileThreads(handle: string, limit = 20): Promise<ProfileThread[]> {
  const rows = await db
    .select({
      id: threads.id,
      title: threads.title,
      postCount: threads.postCount,
      isSolved: sql<boolean>`${threads.solvedPostId} is not null`,
      lastPostedAt: threads.lastPostedAt,
    })
    .from(threads)
    .innerJoin(users, eq(threads.authorId, users.id))
    .where(
      and(
        sql`lower(${users.handle}) = lower(${handle})`,
        sql`${threads.status} <> ${"archived"}`,
        sql`${threads.deletedAt} is null`,
      ),
    )
    .orderBy(desc(threads.lastPostedAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    postCount: row.postCount,
    isSolved: row.isSolved,
    lastPostedAt: row.lastPostedAt.toISOString(),
  }));
}