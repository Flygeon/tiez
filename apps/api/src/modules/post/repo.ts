import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { boards, pollOptions, postRevisions, posts, threadTags, threads, tags, users } from "../../db/schema.ts";

/** 发帖 / 回复的数据访问：楼层号分配与插入必须在同一事务串行化。 */

export interface ThreadForWrite {
  id: string;
  boardId: string;
  authorId: string;
  status: "open" | "locked" | "archived";
  kind: "discussion" | "question" | "announcement" | "poll" | "lottery";
  title: string;
}

export async function findThreadForWrite(id: string): Promise<ThreadForWrite | null> {
  const rows = await db
    .select({
      id: threads.id,
      boardId: threads.boardId,
      authorId: threads.authorId,
      status: threads.status,
      kind: threads.kind,
      title: threads.title,
    })
    .from(threads)
    .where(and(eq(threads.id, id), sql`${threads.deletedAt} is null`))
    .limit(1);

  return rows[0] ?? null;
}

export async function findBoardById(id: string): Promise<{ id: string; slug: string; name: string } | null> {
  const rows = await db
    .select({ id: boards.id, slug: boards.slug, name: boards.name })
    .from(boards)
    .where(eq(boards.id, id))
    .limit(1);

  return rows[0] ?? null;
}

export interface NewThreadInput {
  boardId: string;
  authorId: string;
  title: string;
  /** 用户写的 Markdown 原文，原样存 body_md 供编辑回填。 */
  bodyMd: string;
  /** 渲染并净化后的 HTML。 */
  bodyHtml: string;
  bodyText: string;
  titleTokens: string;
  bodyTokens: string;
  tagSlugs: string[];
  kind: "discussion" | "question" | "announcement" | "poll" | "lottery";
  /** 只有投票帖有值，顺序即展示顺序。 */
  pollOptions?: string[];
  pollVisibility: "public" | "after_vote" | "author_only";
  minTrustLevel?: number;
  lotteryPrize?: string | null;
  lotteryWinnerCount?: number;
}

/** 建主题 + 首楼，同一事务；首楼固定第 1 楼，用 update ... returning 拿号以行锁覆盖并发。 */
export async function createThreadWithFirstPost(
  input: NewThreadInput,
): Promise<{ threadId: string; threadNumber: number; postId: string }> {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(threads)
      .values({
        boardId: input.boardId,
        authorId: input.authorId,
        title: input.title,
        kind: input.kind,
        pollVisibility: input.pollVisibility,
        minTrustLevel: input.minTrustLevel ?? 0,
        lotteryPrize: input.lotteryPrize ?? null,
        lotteryWinnerCount: input.lotteryWinnerCount ?? 1,
        titleTokens: input.titleTokens,
        bodyTokens: input.bodyTokens,
        postSeq: 1,
        postCount: 0,
        lastPostedAt: new Date(),
      })
      .returning({ id: threads.id, number: threads.number });

    const thread = inserted[0];
    if (!thread) throw new Error("建主题后没有返回行");

    const postRows = await tx
      .insert(posts)
      .values({
        threadId: thread.id,
        authorId: input.authorId,
        floor: 1,
        bodyMd: input.bodyMd,
        bodyHtml: input.bodyHtml,
        bodyText: input.bodyText,
      })
      .returning({ id: posts.id });

    const post = postRows[0];
    if (!post) throw new Error("建首楼后没有返回行");

    // 选项与主题同一事务：建帖成功但选项没写进去的投票帖是不可修复的空壳。
    if (input.kind === "poll" && input.pollOptions && input.pollOptions.length > 0) {
      await tx.insert(pollOptions).values(
        input.pollOptions.map((label, index) => ({
          threadId: thread.id,
          label,
          position: index,
        })),
      );
    }

    if (input.tagSlugs.length > 0) {
      await attachTags(tx, thread.id, input.tagSlugs);
    }

    return { threadId: thread.id, threadNumber: thread.number, postId: post.id };
  });
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** 挂标签：按 slug 复用或新建，并递增 usage_count（热门标签排序的唯一依据）。 */
async function attachTags(tx: Tx, threadId: string, slugs: string[]): Promise<void> {
  const unique = [...new Set(slugs.map((slug) => slug.trim().toLowerCase()).filter(Boolean))];
  if (unique.length === 0) return;

  const existing = await tx
    .select({ id: tags.id, slug: tags.slug })
    .from(tags)
    .where(inArray(sql`lower(${tags.slug})`, unique));

  const bySlug = new Map(existing.map((row) => [row.slug.toLowerCase(), row.id]));

  const missing = unique.filter((slug) => !bySlug.has(slug));
  if (missing.length > 0) {
    const created = await tx
      .insert(tags)
      .values(missing.map((slug) => ({ slug, name: slug })))
      .returning({ id: tags.id, slug: tags.slug });
    for (const row of created) bySlug.set(row.slug.toLowerCase(), row.id);
  }

  const tagIds = unique.map((slug) => bySlug.get(slug)).filter((id): id is string => Boolean(id));
  if (tagIds.length === 0) return;

  await tx
    .insert(threadTags)
    .values(tagIds.map((tagId) => ({ threadId, tagId })))
    // 同一主题重复挂同一个标签不该报错，直接跳过。
    .onConflictDoNothing();

  await tx
    .update(tags)
    .set({ usageCount: sql`${tags.usageCount} + 1` })
    .where(inArray(tags.id, tagIds));
}

export interface PostForWrite {
  id: string;
  threadId: string;
  authorId: string;
  floor: number;
  state: "visible" | "hidden" | "deleted";
  bodyHtml: string;
  /** 被回复楼层的 id。通知要据此找到「谁在等这个答复」。 */
  replyToId: string | null;
}

export async function findPostForWrite(id: string): Promise<PostForWrite | null> {
  const rows = await db
    .select({
      id: posts.id,
      threadId: posts.threadId,
      authorId: posts.authorId,
      floor: posts.floor,
      state: posts.state,
      bodyHtml: posts.bodyHtml,
      replyToId: posts.replyToId,
    })
    .from(posts)
    .where(eq(posts.id, id))
    .limit(1);

  return rows[0] ?? null;
}

/** 追加楼层在同一事务内先 update ... returning 拿号、再 insert、最后更新 post_count，顺序不可调换。 */
export async function appendPost(input: {
  threadId: string;
  authorId: string;
  bodyMd: string;
  bodyHtml: string;
  bodyText: string;
  replyToId?: string | null;
  quotePostId?: string | null;
}): Promise<{ id: string; floor: number }> {
  return db.transaction(async (tx) => {
    const seqRows = await tx
      .update(threads)
      .set({ postSeq: sql`${threads.postSeq} + 1` })
      .where(eq(threads.id, input.threadId))
      .returning({ postSeq: threads.postSeq });

    const seq = seqRows[0];
    if (!seq) throw new Error("主题不存在，无法分配楼层号");

    const inserted = await tx
      .insert(posts)
      .values({
        threadId: input.threadId,
        authorId: input.authorId,
        floor: seq.postSeq,
        replyToId: input.replyToId ?? null,
        quotePostId: input.quotePostId ?? null,
        bodyMd: input.bodyMd,
        bodyHtml: input.bodyHtml,
        bodyText: input.bodyText,
      })
      .returning({ id: posts.id, floor: posts.floor });

    const post = inserted[0];
    if (!post) throw new Error("插入楼层后没有返回行");

    await tx
      .update(threads)
      .set({
        postCount: sql`${threads.postCount} + 1`,
        lastPostedAt: new Date(),
      })
      .where(eq(threads.id, input.threadId));

    return post;
  });
}

/** 改楼层正文并留修订快照：快照存改动前旧内容，且与版本号递增同一事务。 */
export async function updatePostBody(
  postId: string,
  bodyMd: string,
  bodyHtml: string,
  bodyText: string,
  editorId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const current = await tx
      .select({ bodyMd: posts.bodyMd, bodyHtml: posts.bodyHtml })
      .from(posts)
      .where(eq(posts.id, postId))
      .limit(1);

    const before = current[0];
    if (!before) throw new Error("楼层不存在，无法记录修订");

    await tx.insert(postRevisions).values({
      postId,
      editorId,
      bodyMd: before.bodyMd,
      bodyHtml: before.bodyHtml,
    });

    await tx
      .update(posts)
      .set({
        bodyMd,
        bodyHtml,
        bodyText,
        editedAt: new Date(),
        editCount: sql`${posts.editCount} + 1`,
      })
      .where(eq(posts.id, postId));
  });
}

/** 软删除楼层只改 state，不减 post_seq（楼层号须留洞），但要减 post_count。 */
export async function softDeletePost(postId: string, threadId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(posts).set({ state: "deleted" }).where(eq(posts.id, postId));
    await tx
      .update(threads)
      .set({ postCount: sql`greatest(${threads.postCount} - 1, 0)` })
      .where(eq(threads.id, threadId));
  });
}

export async function setSolvedPost(threadId: string, postId: string | null): Promise<void> {
  await db.update(threads).set({ solvedPostId: postId }).where(eq(threads.id, threadId));
}

export interface PostRevisionRow {
  id: string;
  bodyMd: string;
  bodyHtml: string;
  editorHandle: string;
  editorDisplayName: string;
  createdAt: Date;
}

export async function listPostRevisions(postId: string): Promise<PostRevisionRow[]> {
  return db
    .select({
      id: postRevisions.id,
      bodyMd: postRevisions.bodyMd,
      bodyHtml: postRevisions.bodyHtml,
      editorHandle: users.handle,
      editorDisplayName: users.displayName,
      createdAt: postRevisions.createdAt,
    })
    .from(postRevisions)
    .innerJoin(users, eq(postRevisions.editorId, users.id))
    .where(eq(postRevisions.postId, postId))
    .orderBy(desc(postRevisions.createdAt))
    .limit(50);
}

export async function findPostBelongsToThread(postId: string, threadId: string): Promise<boolean> {
  const rows = await db
    .select({ id: posts.id })
    .from(posts)
    .where(and(eq(posts.id, postId), eq(posts.threadId, threadId)))
    .limit(1);
  return rows.length > 0;
}

/** 被回复楼层的作者。通知要知道「谁在等这个答复」。 */
export async function findPostAuthorId(postId: string): Promise<string | null> {
  const rows = await db
    .select({ authorId: posts.authorId })
    .from(posts)
    .where(eq(posts.id, postId))
    .limit(1);
  return rows[0]?.authorId ?? null;
}

/** 作者信息：回复后前端要立刻显示「我刚发的那一层」，不必整页重载。 */
export async function findPostDetail(postId: string): Promise<{
  id: string;
  threadId: string;
  state: string;
  floor: number;
  bodyMd: string;
  bodyHtml: string;
  createdAt: Date;
  editedAt: Date | null;
  editCount: number;
  authorHandle: string;
  authorDisplayName: string;
  authorAvatarUrl: string | null;
  authorRole: string;
  authorTrustLevel: number;
  isThreadAuthor: boolean;
} | null> {
  const rows = await db
    .select({
      id: posts.id,
      threadId: posts.threadId,
      state: posts.state,
      floor: posts.floor,
      bodyMd: posts.bodyMd,
      bodyHtml: posts.bodyHtml,
      createdAt: posts.createdAt,
      editedAt: posts.editedAt,
      editCount: posts.editCount,
      authorHandle: users.handle,
      authorDisplayName: users.displayName,
      authorAvatarUrl: users.avatarUrl,
      authorRole: users.role,
      authorTrustLevel: users.trustLevel,
      threadAuthorId: threads.authorId,
      postAuthorId: posts.authorId,
    })
    .from(posts)
    .innerJoin(users, eq(posts.authorId, users.id))
    .innerJoin(threads, eq(posts.threadId, threads.id))
    .where(eq(posts.id, postId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  return {
    id: row.id,
    threadId: row.threadId,
    state: row.state,
    floor: row.floor,
    bodyMd: row.bodyMd,
    bodyHtml: row.bodyHtml,
    createdAt: row.createdAt,
    editedAt: row.editedAt,
    editCount: row.editCount,
    authorHandle: row.authorHandle,
    authorDisplayName: row.authorDisplayName,
    authorAvatarUrl: row.authorAvatarUrl,
    authorRole: row.authorRole,
    authorTrustLevel: row.authorTrustLevel,
    isThreadAuthor: row.threadAuthorId === row.postAuthorId,
  };
}
