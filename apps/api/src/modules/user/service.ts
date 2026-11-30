import { and, desc, eq, sql } from "drizzle-orm";
import type { ProfilePost, ProfileThread } from "@tiez/shared";
import { db } from "../../db/client.ts";
import { boards, posts, reactions, threads, users } from "../../db/schema.ts";
import { notFound } from "../../lib/errors.ts";
import { followCounts, isFollowing } from "../follow/routes.ts";

/** 公开成员资料有意不返回 email：主页人人可看，邮箱只属于账号设置。 */
export interface PublicProfile {
  /** 会员编号，注册顺序，从 1 开始。对外唯一稳定的账号标识。 */
  memberNo: number;
  handle: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
  role: string;
  trustLevel: number;
  createdAt: string;
  lastSeenAt: string | null;
  stats: {
    threads: number;
    posts: number;
    receivedLikes: number;
    followers: number;
    following: number;
  };
  /** 当前登录者是否已关注此人；未登录或看自己时为 null。 */
  viewerFollows: boolean | null;
}

export async function getProfile(handle: string, viewerId: string | null = null): Promise<PublicProfile> {
  const rows = await db
    .select({
      id: users.id,
      memberNo: users.memberNo,
      handle: users.handle,
      displayName: users.displayName,
      bio: users.bio,
      avatarUrl: users.avatarUrl,
      role: users.role,
      trustLevel: users.trustLevel,
      createdAt: users.createdAt,
      lastSeenAt: users.lastSeenAt,
      status: users.status,
    })
    .from(users)
    .where(sql`lower(${users.handle}) = lower(${handle})`)
    .limit(1);

  const row = rows[0];
  // 已注销账号一律当作不存在，空页只会让被注销的人继续被搜到。
  if (!row || row.status === "deleted") throw notFound("成员不存在");

  // 几项统计互不依赖，并发查：原来串行六次往返
  const [[threadRow], [postRow], [likeRow], counts, viewerFollows] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(threads)
      .where(
        and(
          eq(threads.authorId, row.id),
          sql`${threads.status} <> ${"archived"}`,
          sql`${threads.deletedAt} is null`,
        ),
      ),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(posts)
      .where(and(eq(posts.authorId, row.id), sql`${posts.state} = ${"visible"}`)),
    /** 收到的赞：别人给我发的楼层点的赞（自己赞自己不算）。 */
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(reactions)
      .innerJoin(posts, eq(reactions.postId, posts.id))
      .where(and(eq(posts.authorId, row.id), sql`${reactions.userId} <> ${row.id}`)),
    followCounts(row.id),
    viewerId && viewerId !== row.id ? isFollowing(viewerId, row.id) : Promise.resolve(null),
  ]);

  return {
    memberNo: row.memberNo,
    handle: row.handle,
    displayName: row.displayName,
    bio: row.bio,
    avatarUrl: row.avatarUrl,
    role: row.role,
    trustLevel: row.trustLevel,
    createdAt: row.createdAt.toISOString(),
    lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
    stats: {
      threads: threadRow?.count ?? 0,
      posts: postRow?.count ?? 0,
      receivedLikes: likeRow?.count ?? 0,
      followers: counts.followers,
      following: counts.following,
    },
    viewerFollows,
  };
}


export async function getProfileThreads(handle: string, limit = 30): Promise<ProfileThread[]> {
  const rows = await db
    .select({
      id: threads.id,
      number: threads.number,
      title: threads.title,
      postCount: threads.postCount,
      viewCount: threads.viewCount,
      isSolved: sql<boolean>`${threads.solvedPostId} is not null`,
      createdAt: threads.createdAt,
      lastPostedAt: threads.lastPostedAt,
      boardSlug: boards.slug,
      boardName: boards.name,
    })
    .from(threads)
    .innerJoin(users, eq(threads.authorId, users.id))
    .innerJoin(boards, eq(threads.boardId, boards.id))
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
    number: row.number,
    title: row.title,
    postCount: row.postCount,
    viewCount: row.viewCount,
    isSolved: row.isSolved,
    createdAt: row.createdAt.toISOString(),
    lastPostedAt: row.lastPostedAt.toISOString(),
    board: { slug: row.boardSlug, name: row.boardName },
  }));
}

/** 最近回复（不含主楼）：摘要在库里截断，不把整段正文传给前端 */
export async function getProfilePosts(handle: string, limit = 30): Promise<ProfilePost[]> {
  const rows = await db
    .select({
      id: posts.id,
      floor: posts.floor,
      excerpt: sql<string>`left(${posts.bodyText}, 140)`,
      createdAt: posts.createdAt,
      threadNumber: threads.number,
      threadTitle: threads.title,
    })
    .from(posts)
    .innerJoin(users, eq(posts.authorId, users.id))
    .innerJoin(threads, eq(posts.threadId, threads.id))
    .where(
      and(
        sql`lower(${users.handle}) = lower(${handle})`,
        sql`${posts.state} = ${"visible"}`,
        sql`${posts.floor} > 1`,
        sql`${threads.status} <> ${"archived"}`,
        sql`${threads.deletedAt} is null`,
      ),
    )
    .orderBy(desc(posts.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    floor: row.floor,
    excerpt: row.excerpt,
    createdAt: row.createdAt.toISOString(),
    thread: { number: row.threadNumber, title: row.threadTitle },
  }));
}