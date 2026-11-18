import { and, desc, eq, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { entries, entryRevisions, entrySources, links, threads, users } from "../../db/schema.ts";

/**
 * 条目的数据层。
 *
 * 一条不变量贯穿全文件：条目的 slug 是小写唯一的，
 * 所以任何按 slug 查的地方都必须走 lower() 比较 —— 与唯一索引的表达式一致。
 */

export interface EntryRow {
  id: string;
  slug: string;
  title: string;
  bodyHtml: string;
  bodyText: string;
  status: "draft" | "published" | "archived";
  version: number;
  createdAt: Date;
  updatedAt: Date;
  createdByHandle: string;
  createdByDisplayName: string;
  updatedByHandle: string | null;
}

const ENTRY_COLUMNS = {
  id: entries.id,
  slug: entries.slug,
  title: entries.title,
  bodyHtml: entries.bodyHtml,
  bodyText: entries.bodyText,
  status: entries.status,
  version: entries.version,
  createdAt: entries.createdAt,
  updatedAt: entries.updatedAt,
  createdByHandle: users.handle,
  createdByDisplayName: users.displayName,
  updatedByHandle: sql<string | null>`(select handle from users u2 where u2.id = ${entries.updatedBy})`,
} as const;

export async function listEntries(options: {
  status?: "draft" | "published" | "archived";
  after?: { key: string; id: string };
  limit: number;
}): Promise<{ rows: EntryRow[]; nextCursor: { key: string; id: string } | null }> {
  const conditions: SQL[] = [];
  if (options.status) conditions.push(eq(entries.status, options.status));
  if (options.after) {
    const cursorTime = new Date(options.after.key);
    const tie = and(eq(entries.updatedAt, cursorTime), lt(entries.id, options.after.id))!;
    conditions.push(or(lt(entries.updatedAt, cursorTime), tie) as SQL);
  }

  const rows = await db
    .select(ENTRY_COLUMNS)
    .from(entries)
    .innerJoin(users, eq(entries.createdBy, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    // 最近更新的在前：条目是「活文档」，读者关心哪些刚被改过。
    .orderBy(desc(entries.updatedAt), desc(entries.id))
    .limit(options.limit + 1);

  const hasMore = rows.length > options.limit;
  const page = hasMore ? rows.slice(0, options.limit) : rows;
  const last = page[page.length - 1];
  return {
    rows: page,
    nextCursor: hasMore && last ? { key: last.updatedAt.toISOString(), id: last.id } : null,
  };
}

export async function findEntryBySlug(slug: string): Promise<EntryRow | null> {
  const rows = await db
    .select(ENTRY_COLUMNS)
    .from(entries)
    .innerJoin(users, eq(entries.createdBy, users.id))
    .where(sql`lower(${entries.slug}) = lower(${slug})`)
    .limit(1);
  return rows[0] ?? null;
}

export async function entrySlugExists(slug: string): Promise<boolean> {
  const rows = await db
    .select({ id: entries.id })
    .from(entries)
    .where(sql`lower(${entries.slug}) = lower(${slug})`)
    .limit(1);
  return rows.length > 0;
}

export async function findEntryIdsBySlugs(slugs: string[]): Promise<Map<string, { id: string; slug: string }>> {
  const result = new Map<string, { id: string; slug: string }>();
  if (slugs.length === 0) return result;
  const rows = await db
    .select({ id: entries.id, slug: entries.slug })
    .from(entries)
    .where(inArray(sql`lower(${entries.slug})`, slugs.map((s) => s.toLowerCase())));
  for (const row of rows) result.set(row.slug.toLowerCase(), row);
  return result;
}

export interface NewEntryInput {
  slug: string;
  title: string;
  bodyHtml: string;
  bodyText: string;
  titleTokens: string;
  bodyTokens: string;
  status: "draft" | "published";
  authorId: string;
  sourceThreadIds: string[];
}

/** 建条目：条目本身 + 素材关系 + 首版快照，同一事务。 */
export async function createEntry(input: NewEntryInput): Promise<{ id: string; slug: string }> {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(entries)
      .values({
        slug: input.slug,
        title: input.title,
        bodyHtml: input.bodyHtml,
        bodyText: input.bodyText,
        titleTokens: input.titleTokens,
        bodyTokens: input.bodyTokens,
        status: input.status,
        version: 1,
        createdBy: input.authorId,
        updatedBy: input.authorId,
      })
      .returning({ id: entries.id, slug: entries.slug });

    const entry = inserted[0];
    if (!entry) throw new Error("建条目后没有返回行");

    // 首版也写一条 revision：否则「版本历史」在第一次编辑之前是空的，
    // 读者会以为这一版没有记录。
    await tx.insert(entryRevisions).values({
      entryId: entry.id,
      editorId: input.authorId,
      version: 1,
      title: input.title,
      bodyHtml: input.bodyHtml,
    });

    if (input.sourceThreadIds.length > 0) {
      await tx
        .insert(entrySources)
        .values(input.sourceThreadIds.map((threadId) => ({ entryId: entry.id, threadId })))
        .onConflictDoNothing();
    }

    return entry;
  });
}

export interface UpdateEntryInput {
  title: string;
  bodyHtml: string;
  bodyText: string;
  titleTokens: string;
  bodyTokens: string;
  status: "draft" | "published";
  editorId: string;
  sourceThreadIds: string[];
}

/**
 * 改条目：写一条 revision、version +1、替换素材关系，同一事务。
 *
 * 素材用「先删后插」而不是 diff：素材最多几十条，
 * diff 的代码量换不来任何实际的性能收益，而且更容易漏掉一种删除情况。
 */
export async function updateEntry(
  id: string,
  input: UpdateEntryInput,
): Promise<{ version: number }> {
  return db.transaction(async (tx) => {
    const current = await tx
      .select({ version: entries.version })
      .from(entries)
      .where(eq(entries.id, id))
      .limit(1);
    const baseVersion = current[0]?.version ?? 1;
    const nextVersion = baseVersion + 1;

    await tx
      .update(entries)
      .set({
        title: input.title,
        bodyHtml: input.bodyHtml,
        bodyText: input.bodyText,
        titleTokens: input.titleTokens,
        bodyTokens: input.bodyTokens,
        status: input.status,
        version: nextVersion,
        updatedBy: input.editorId,
        updatedAt: new Date(),
      })
      .where(eq(entries.id, id));

    await tx.insert(entryRevisions).values({
      entryId: id,
      editorId: input.editorId,
      version: nextVersion,
      title: input.title,
      bodyHtml: input.bodyHtml,
    });

    await tx.delete(entrySources).where(eq(entrySources.entryId, id));
    if (input.sourceThreadIds.length > 0) {
      await tx
        .insert(entrySources)
        .values(input.sourceThreadIds.map((threadId) => ({ entryId: id, threadId })))
        .onConflictDoNothing();
    }

    return { version: nextVersion };
  });
}

export async function archiveEntry(id: string, editorId: string): Promise<void> {
  await db
    .update(entries)
    .set({ status: "archived", updatedBy: editorId, updatedAt: new Date() })
    .where(eq(entries.id, id));
}

export interface SourceThread {
  id: string;
  title: string;
  note: string | null;
}

export async function listSources(entryId: string): Promise<SourceThread[]> {
  const rows = await db
    .select({ id: threads.id, title: threads.title, note: entrySources.note })
    .from(entrySources)
    .innerJoin(threads, eq(entrySources.threadId, threads.id))
    .where(eq(entrySources.entryId, entryId));
  return rows;
}

export interface RevisionRow {
  version: number;
  title: string;
  createdAt: Date;
  editorHandle: string;
}

export async function listRevisions(entryId: string): Promise<RevisionRow[]> {
  return db
    .select({
      version: entryRevisions.version,
      title: entryRevisions.title,
      createdAt: entryRevisions.createdAt,
      editorHandle: users.handle,
    })
    .from(entryRevisions)
    .innerJoin(users, eq(entryRevisions.editorId, users.id))
    .where(eq(entryRevisions.entryId, entryId))
    .orderBy(desc(entryRevisions.version));
}

export interface BacklinkRow {
  sourceType: "entry" | "post";
  /** 来源条目的 slug，或来源楼层所在主题的 id + 楼层号。 */
  entrySlug: string | null;
  entryTitle: string | null;
  threadId: string | null;
  threadTitle: string | null;
  postFloor: number | null;
}

/** 反链：哪些条目与楼层指向了这个条目。 */
export async function listBacklinks(entryId: string): Promise<BacklinkRow[]> {
  const rows = await db
    .select({
      sourceType: links.sourceType,
      entrySlug: sql<string | null>`(select slug from entries e2 where e2.id = ${links.sourceEntryId})`,
      entryTitle: sql<string | null>`(select title from entries e2 where e2.id = ${links.sourceEntryId})`,
      threadId: sql<string | null>`(select thread_id from posts p where p.id = ${links.sourcePostId})`,
      threadTitle: sql<string | null>`(select t.title from posts p join threads t on t.id = p.thread_id where p.id = ${links.sourcePostId})`,
      postFloor: sql<number | null>`(select floor from posts p where p.id = ${links.sourcePostId})`,
    })
    .from(links)
    .where(eq(links.targetEntryId, entryId));
  return rows;
}

/**
 * 重建某个来源的链接关系。
 *
 * 先删掉这个来源的全部链接再重插：编辑正文可能删掉或新增链接，
 * diff 需要知道「旧链接有哪些」，而这些信息就在表里，重插更简单也更不容易错。
 */
export async function replaceLinksForEntry(
  entryId: string,
  targets: Array<{ targetEntryId: string }>,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(links).where(and(eq(links.sourceType, "entry"), eq(links.sourceEntryId, entryId)));
    if (targets.length === 0) return;
    await tx
      .insert(links)
      .values(
        targets.map((target) => ({
          targetEntryId: target.targetEntryId,
          sourceType: "entry" as const,
          sourceEntryId: entryId,
        })),
      )
      .onConflictDoNothing();
  });
}

export async function replaceLinksForPost(
  postId: string,
  targets: Array<{ targetEntryId: string }>,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(links).where(and(eq(links.sourceType, "post"), eq(links.sourcePostId, postId)));
    if (targets.length === 0) return;
    await tx
      .insert(links)
      .values(
        targets.map((target) => ({
          targetEntryId: target.targetEntryId,
          sourceType: "post" as const,
          sourcePostId: postId,
        })),
      )
      .onConflictDoNothing();
  });
}