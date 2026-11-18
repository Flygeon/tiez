import { clampLimit, decodeCursor, encodeCursor } from "../../lib/cursor.ts";
import { conflict, forbidden, notFound, unauthorized, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { sanitizeBody } from "../../lib/content.ts";
import { hasGrant } from "../admin/privileges-repo.ts";
import { tokenizeForSearch } from "../../lib/tokens.ts";
import { extractWikiLinks } from "../../lib/wikilink.ts";
import {
  archiveEntry,
  createEntry,
  entrySlugExists,
  findEntryBySlug,
  findEntryIdsBySlugs,
  listBacklinks,
  listEntries,
  listRevisions,
  listSources,
  replaceLinksForEntry,
  updateEntry,
  type EntryRow,
} from "./repo.ts";
import { findThreadForWrite } from "../post/repo.ts";
import { getSettings } from "../settings/service.ts";

/**
 * 条目的业务逻辑。
 *
 * 谁能写条目（spec D-10 的建议）：信任等级 3 或维护者。
 * 条目会被当成「这个社区的官方结论」，门槛低于编辑他人内容会失控。
 */

/** 谁能写条目：维护者、权限组里勾了「编辑条目」的人、以及够信任等级的成员。 */
async function canEditEntries(user: SessionUser | null): Promise<boolean> {
  if (!user) return false;
  return hasGrant(user.id, "entry.write");
}

async function assertCanEditEntry(user: SessionUser, minTrust: number): Promise<void> {
  if (!user) throw unauthorized("请先登录");
  if (user.status === "suspended") throw forbidden("账号已被禁言，暂时不能编辑条目");
  if (user.status === "deleted") throw forbidden("这个账号已注销");

  if (await canEditEntries(user)) return;
  if (user.trustLevel < minTrust) {
    throw forbidden("只有信任等级 " + minTrust + " 或维护者可以编辑条目");
  }
}

/**
 * slug 规则。
 *
 * 它是 URL 的一部分（/w/:slug），也是 [[链接]] 的解析键，所以只允许
 * 字母数字与连字符：一旦允许中文或空格，/w/林 知远 这种链接要到处编码，
 * 而 [[中文 带空格]] 会让人分不清空格算不算。
 */
const SLUG = /^[a-z0-9][a-z0-9-]{1,118}[a-z0-9]$/;

function normalizeSlug(raw: string): string {
  const slug = raw.trim().toLowerCase();
  if (!SLUG.test(slug)) {
    throw validationFailed(
      "slug 只能用字母、数字与连字符，2 到 120 个字符，且不能以连字符开头或结尾",
      [{ field: "slug", message: "格式不正确" }],
    );
  }
  return slug;
}

export interface EntryItem {
  id: string;
  slug: string;
  title: string;
  status: "draft" | "published" | "archived";
  version: number;
  createdAt: string;
  updatedAt: string;
  author: { handle: string; displayName: string };
}

function toItem(row: EntryRow): EntryItem {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    status: row.status,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    author: { handle: row.createdByHandle, displayName: row.createdByDisplayName },
  };
}

export async function getEntries(params: { cursor?: string; limit?: string }): Promise<{
  entries: EntryItem[];
  nextCursor: string | null;
}> {
  const limit = clampLimit(params.limit);
  let after: { key: string; id: string } | undefined;
  if (params.cursor) after = decodeCursor(params.cursor);

  // 列表只给已发布：草稿是作者自己还在改的东西，不该出现在公共目录里。
  const { rows, nextCursor } = await listEntries({ status: "published", after, limit });
  return {
    entries: rows.map(toItem),
    nextCursor: nextCursor ? encodeCursor(nextCursor) : null,
  };
}

export interface EntryDetail extends EntryItem {
  bodyHtml: string;
  sources: Array<{ id: string; title: string; note: string | null }>;
  backlinks: Array<{
    sourceType: "entry" | "post";
    label: string;
    href: string;
  }>;
  canEdit: boolean;
}

export async function getEntry(
  slug: string,
  viewer: SessionUser | null,
): Promise<EntryDetail> {
  const row = await findEntryBySlug(slug);
  if (!row) throw notFound("条目不存在");

  // 归档的条目对非维护者不可见：归档是「这条结论已过时」，但保留历史。
  const canManage = await canEditEntries(viewer);
  if (row.status === "archived" && !canManage) throw notFound("条目不存在");
  // 草稿只给作者与维护者看。
  if (row.status === "draft" && !canManage && viewer?.handle !== row.createdByHandle) {
    throw notFound("条目不存在");
  }

  const [sources, backlinks] = await Promise.all([listSources(row.id), listBacklinks(row.id)]);

  return {
    ...toItem(row),
    bodyHtml: row.bodyHtml,
    sources: sources.map((s) => ({ id: s.id, title: s.title, note: s.note })),
    backlinks: backlinks.map((b) =>
      b.sourceType === "entry"
        ? {
            sourceType: "entry" as const,
            label: b.entryTitle ?? b.entrySlug ?? "未知条目",
            href: `/w/${b.entrySlug ?? ""}`,
          }
        : {
            sourceType: "post" as const,
            label: `${b.threadTitle ?? "未知主题"} · 第 ${b.postFloor ?? "?"} 楼`,
            href: `/t/${b.threadId ?? ""}#floor-${b.postFloor ?? 1}`,
          },
    ),
    canEdit: canManage || (viewer?.trustLevel ?? 0) >= (await getSettings()).entryMinTrust,
  };
}

async function rebuildEntryLinks(entryId: string, bodyHtml: string): Promise<void> {
  const hits = extractWikiLinks(bodyHtml);
  if (hits.length === 0) {
    await replaceLinksForEntry(entryId, []);
    return;
  }
  // 只连到已存在的条目：指向不存在的 slug 不该在 links 里留一条悬空记录，
  // 那种链接的语义是「将来要建」，由前端渲染成 missing 样式。
  const found = await findEntryIdsBySlugs(hits.map((hit) => hit.slug));
  const targets = [...found.values()]
    .filter((target) => target.id !== entryId)
    .map((target) => ({ targetEntryId: target.id }));
  await replaceLinksForEntry(entryId, targets);
}

async function assertSourcesExist(threadIds: string[]): Promise<void> {
  for (const threadId of threadIds) {
    const thread = await findThreadForWrite(threadId);
    if (!thread) throw validationFailed(`素材主题不存在：${threadId}`);
  }
}

export async function postEntry(
  user: SessionUser,
  input: {
    slug: string;
    title: string;
    bodyHtml: string;
    status?: "draft" | "published";
    sourceThreadIds?: string[];
  },
): Promise<{ id: string; slug: string }> {
  const settings = await getSettings();
  await assertCanEditEntry(user, settings.entryMinTrust);

  const slug = normalizeSlug(input.slug);
  if (await entrySlugExists(slug)) throw conflict("这个 slug 已经被占用了");

  const { html, text } = sanitizeBody(input.bodyHtml);
  if (text.trim().length < 2) {
    throw validationFailed("正文清洗后为空，请重新编辑", [{ field: "bodyHtml", message: "正文不能只有格式没有内容" }]);
  }

  const sourceThreadIds = [...new Set(input.sourceThreadIds ?? [])];
  await assertSourcesExist(sourceThreadIds);

  const created = await createEntry({
    slug,
    title: input.title,
    bodyHtml: html,
    bodyText: text,
    titleTokens: tokenizeForSearch(input.title),
    bodyTokens: tokenizeForSearch(text),
    status: input.status ?? "published",
    authorId: user.id,
    sourceThreadIds,
  });

  await rebuildEntryLinks(created.id, html);
  return created;
}

export async function patchEntry(
  user: SessionUser,
  slug: string,
  input: {
    title?: string;
    bodyHtml?: string;
    status?: "draft" | "published";
    sourceThreadIds?: string[];
  },
): Promise<{ version: number }> {
  const settings = await getSettings();
  await assertCanEditEntry(user, settings.entryMinTrust);

  const row = await findEntryBySlug(slug);
  if (!row) throw notFound("条目不存在");

  // 正文优先用新的；没给就沿用旧的（这是「只改标题」的正常情形）。
  const rawBody = input.bodyHtml ?? row.bodyHtml;
  const { html, text } = sanitizeBody(rawBody);
  if (text.trim().length < 2) {
    throw validationFailed("正文清洗后为空，请重新编辑", [{ field: "bodyHtml", message: "正文不能只有格式没有内容" }]);
  }

  const title = input.title ?? row.title;
  const sourceThreadIds = [...new Set(input.sourceThreadIds ?? [])];
  await assertSourcesExist(sourceThreadIds);

  const result = await updateEntry(row.id, {
    title,
    bodyHtml: html,
    bodyText: text,
    titleTokens: tokenizeForSearch(title),
    bodyTokens: tokenizeForSearch(text),
    status: input.status ?? (row.status === "archived" ? "published" : row.status),
    editorId: user.id,
    sourceThreadIds,
  });

  await rebuildEntryLinks(row.id, html);
  return result;
}

export async function deleteEntry(user: SessionUser, slug: string): Promise<void> {
  const settings = await getSettings();
  await assertCanEditEntry(user, settings.entryMinTrust);
  const row = await findEntryBySlug(slug);
  if (!row) throw notFound("条目不存在");
  await archiveEntry(row.id, user.id);
}

export async function getEntryRevisions(slug: string): Promise<{
  revisions: Array<{ version: number; title: string; createdAt: string; editor: { handle: string } }>;
}> {
  const row = await findEntryBySlug(slug);
  if (!row) throw notFound("条目不存在");
  const revisions = await listRevisions(row.id);
  return {
    revisions: revisions.map((r) => ({
      version: r.version,
      title: r.title,
      createdAt: r.createdAt.toISOString(),
      editor: { handle: r.editorHandle },
    })),
  };
}

export async function getEntryBacklinks(slug: string): Promise<{ backlinks: EntryDetail["backlinks"] }> {
  const detail = await getEntry(slug, null);
  return { backlinks: detail.backlinks };
}

/** 只查 slug 是否存在，供「链接目标解析」用。不暴露条目内容。 */
export async function resolveEntrySlugs(slugs: string[]): Promise<Record<string, string>> {
  const found = await findEntryIdsBySlugs(slugs);
  const out: Record<string, string> = {};
  for (const [slug] of found) out[slug] = `/w/${slug}`;
  return out;
}