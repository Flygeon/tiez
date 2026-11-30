import { eq } from "drizzle-orm";
import type { ThreadListItem, ThreadPickResponse } from "@tiez/shared";
import { db } from "../../db/client.ts";
import { userBlocks } from "../../db/schema.ts";
import { clampLimit, decodeCursor, encodeCursor } from "../../lib/cursor.ts";
import { tokenizeForSearch } from "../../lib/tokens.ts";
import { forbidden, notFound, unauthorized, validationFailed } from "../../lib/errors.ts";
import { writeAudit } from "../moderation/repo.ts";
import { assertCanModerateBoard, canModerateBoard } from "../moderation/scope.ts";
import { isThreadBookmarked } from "../bookmark/routes.ts";
import type { SessionUser } from "../../lib/session.ts";
import { capabilitiesOf } from "../auth/service.ts";
import { listGrants } from "../admin/privileges-repo.ts";
import { getPoll, type PollPayload } from "../poll/service.ts";
import { getLotteryPayload, type LotteryPayload } from "../lottery/routes.ts";
import { summarizeReactions } from "../reaction/repo.ts";
import { listRewardsForPosts } from "../currency/repo.ts";
import {
  findThreadById,
  findThreadForEdit,
  listPostsByThread,
  listTagsForThreads,
  listLastPostersForThreads,
  findThreadManageState,
  listHotThreads,
  listRelatedThreads,
  listThreads,
  replaceThreadTags,
  softDeleteThread,
  updateThreadBoard,
  updateThreadManageState,
  updateThreadTitle,
  type ThreadListRow,
  type ThreadManageState,
  type ThreadSort,
} from "./repo.ts";

/** 列表项形状与前端共用一份定义（packages/shared），改字段两边一起编译不过 */
export type { ThreadListItem } from "@tiez/shared";

function toListItem(
  row: ThreadListRow,
  tagRows: Array<{ slug: string; name: string }>,
  lastPosterName: string | null = null,
): ThreadListItem {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    status: row.status,
    kind: row.kind,
    isPinned: row.isPinned,
    isFeatured: row.isFeatured,
    isSolved: row.isSolved,
    solvedPostId: row.solvedPostId,
    postCount: row.postCount,
    viewCount: row.viewCount,
    // 时间统一转成 ISO 8601 UTC 字符串，避免依赖调用方的序列化器。
    lastPostedAt: row.lastPostedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    board: { slug: row.boardSlug, name: row.boardName },
    author: {
      handle: row.authorHandle,
      displayName: row.authorDisplayName,
      avatarUrl: row.authorAvatarUrl,
    },
    tags: tagRows.map((tag) => ({ slug: tag.slug, name: tag.name })),
    lastPosterName,
    maxFloor: row.maxFloor,
    highlighted: row.highlighted,
    readFloor: row.readFloor,
  };
}

/** 批量补标签与末位回复人，列表、热门、相关主题共用 */
async function decorateRows(rows: ThreadListRow[]): Promise<ThreadListItem[]> {
  const threadIds = rows.map((row) => row.id);
  if (threadIds.length === 0) return [];
  const [tagRows, lastPosters] = await Promise.all([
    listTagsForThreads(threadIds),
    listLastPostersForThreads(threadIds),
  ]);
  const tagsByThread = new Map<string, Array<{ slug: string; name: string }>>();
  for (const tag of tagRows) {
    const bucket = tagsByThread.get(tag.threadId);
    if (bucket) bucket.push({ slug: tag.slug, name: tag.name });
    else tagsByThread.set(tag.threadId, [{ slug: tag.slug, name: tag.name }]);
  }
  const lastPosterByThread = new Map(lastPosters.map((poster) => [poster.threadId, poster.displayName]));
  return rows.map((row) =>
    toListItem(row, tagsByThread.get(row.id) ?? [], lastPosterByThread.get(row.id) ?? null),
  );
}

export async function getHotThreads(viewerId: string | null): Promise<ThreadPickResponse> {
  return { threads: await decorateRows(await listHotThreads(20, viewerId ?? undefined)) };
}

export async function getRelatedThreads(threadId: string): Promise<ThreadPickResponse> {
  return { threads: await decorateRows(await listRelatedThreads(threadId, 5)) };
}

const VALID_SORTS: ThreadSort[] = ["recent", "newest", "most_replied"];

function parseSort(raw: string | undefined): ThreadSort {
  if (!raw) return "recent";
  if ((VALID_SORTS as string[]).includes(raw)) return raw as ThreadSort;
  throw validationFailed(`排序方式只能是 ${VALID_SORTS.join(" / ")}`);
}

export interface ThreadListQuery {
  board?: string;
  /** 标签 slug。给了就只列挂了该标签的主题。 */
  tag?: string;
  sort?: string;
  filter?: string;
  cursor?: string;
  limit?: string;
}

export async function getThreads(query: ThreadListQuery, viewerId: string | null = null): Promise<{
  threads: ThreadListItem[];
  nextCursor: string | null;
}> {
  const sort = parseSort(query.sort);
  const limit = clampLimit(query.limit);

  // cursor 必须记录排序键：切换排序后旧游标字段类型对不上，须拒绝。
  let after: { key: string; id: string } | undefined;
  if (query.cursor) {
    after = decodeCursor(query.cursor);
  }

  const featuredOnly = query.filter === "featured";
  const solvedOnly = query.filter === "solved";
  const followingOnly = query.filter === "following";
  if (query.filter && !featuredOnly && !solvedOnly && !followingOnly && query.filter !== "all") {
    throw validationFailed("筛选条件只能是 all / featured / solved / following");
  }
  // 「关注」是「我的」视角，没有登录身份就没有可筛的对象
  if (followingOnly && !viewerId) throw unauthorized();

  const { rows, nextCursor } = await listThreads({
    boardSlug: query.board,
    // 空串等同于没给（前端标签页外会带空参数），按空标签过滤会查不到。
    tagSlug: query.tag?.trim() || undefined,
    sort,
    featuredOnly,
    solvedOnly,
    followedBy: followingOnly && viewerId ? viewerId : undefined,
    viewerId: viewerId ?? undefined,
    after,
    limit,
  });

  return {
    threads: await decorateRows(rows),
    nextCursor: nextCursor ? encodeCursor(nextCursor) : null,
  };
}

export type ThreadPostItem = ThreadDetail["posts"][number];

export interface ThreadPostsPage {
  posts: ThreadPostItem[];
  hasMorePosts: boolean;
  nextPostCursor: number | null;
}

export interface ThreadDetail {
  thread: ThreadListItem;
  /** 当前登录者在该板块的维护权；前端据此显隐按钮，不是安全边界。 */
  canModerate: boolean;
  bookmarked: boolean;
  minTrustLevel: number;
  gateLocked: boolean;
  lottery: LotteryPayload | null;
  posts: Array<{
    id: string;
    floor: number;
    /** Markdown 原文，编辑框回填用；展示只用 bodyHtml。 */
    bodyMd: string;
    bodyHtml: string;
    state: string;
    isThreadAuthor: boolean;
    /** 作者被当前登录者屏蔽：前端折叠显示 */
    authorBlocked: boolean;
    createdAt: string;
    editedAt: string | null;
    editCount: number;
    author: {
      handle: string;
      displayName: string;
      avatarUrl: string | null;
      role: string;
      trustLevel: number;
    };
    replyTo: { id: string; floor: number; handle: string } | null;
    quote: { id: string; floor: number; handle: string; bodyText: string } | null;
    /** 点赞数；viewerId 为 null（未登录）时 mine 恒为 false。 */
    reaction: { count: number; mine: boolean };
    /** 当前登录者是否可以编辑/删除这一层（作者本人或维护者）。 */
    canEdit: boolean;
    canDelete: boolean;
    /** 该层收到的打赏，最新在前；与楼层一起返回避免逐层请求。 */
    rewards: Array<{
      id: string;
      amount: number;
      currencyCode: string;
      message: string | null;
      fromHandle: string;
      createdAt: string;
    }>;
  }>;
  hasMorePosts: boolean;
  nextPostCursor: number | null;
  /** 投票数据仅投票帖有，票数每次读取现算，不维护计数器。 */
  poll: PollPayload | null;
  /** 当前登录者的身份，未登录为 null。前端据此决定显隐，真正的判定仍在服务端。 */
  viewer: {
    id: string;
    handle: string;
    role: string;
    capabilities: string[];
  } | null;
}

async function hydratePosts(
  postRows: Awaited<ReturnType<typeof listPostsByThread>>,
  viewer: SessionUser | null,
  boardModerator: boolean,
): Promise<ThreadPostItem[]> {
  const postIds = postRows.map((post) => post.id);
  const [reactionMap, rewardRows, blockedRows] = await Promise.all([
    summarizeReactions(postIds, viewer?.id ?? null),
    listRewardsForPosts(postIds),
    viewer
      ? db
          .select({ id: userBlocks.blockedId })
          .from(userBlocks)
          .where(eq(userBlocks.blockerId, viewer.id))
      : Promise.resolve([]),
  ]);
  const blockedIds = new Set(blockedRows.map((row) => row.id));
  const rewardMap = new Map<string, typeof rewardRows>();
  for (const item of rewardRows) {
    const bucket = rewardMap.get(item.postId);
    if (bucket) bucket.push(item);
    else rewardMap.set(item.postId, [item]);
  }

  return postRows.map((post) => ({
    id: post.id,
    floor: post.floor,
    // Markdown 原文只用来回填编辑框，只给能编辑的人；其余人只要 bodyHtml，楼层响应体约小一半
    bodyMd: post.state === "visible" && viewer !== null && post.authorId === viewer.id ? post.bodyMd : "",
    bodyHtml: post.state === "visible" ? post.bodyHtml : "",
    state: post.state,
    isThreadAuthor: post.isThreadAuthor,
    authorBlocked: blockedIds.has(post.authorId),
    createdAt: post.createdAt.toISOString(),
    editedAt: post.editedAt ? post.editedAt.toISOString() : null,
    editCount: post.editCount,
    author: {
      handle: post.authorHandle,
      displayName: post.authorDisplayName,
      avatarUrl: post.authorAvatarUrl,
      role: post.authorRole,
      trustLevel: post.authorTrustLevel,
    },
    replyTo: post.replyToId && post.replyToFloor !== null && post.replyToHandle
      ? { id: post.replyToId, floor: post.replyToFloor, handle: post.replyToHandle }
      : null,
    quote: post.quotePostId && post.quoteFloor !== null && post.quoteHandle
      ? {
          id: post.quotePostId,
          floor: post.quoteFloor,
          handle: post.quoteHandle,
          bodyText: post.quoteBodyText ?? "",
        }
      : null,
    reaction: {
      count: reactionMap.get(post.id)?.count ?? 0,
      mine: reactionMap.get(post.id)?.mine ?? false,
    },
    rewards: (rewardMap.get(post.id) ?? []).map((item) => ({
      id: item.id,
      amount: item.amount,
      currencyCode: item.currencyCode,
      message: item.message,
      fromHandle: item.fromHandle,
      createdAt: item.createdAt.toISOString(),
    })),
    canEdit: viewer !== null && post.authorId === viewer.id && post.state === "visible",
    canDelete:
      viewer !== null &&
      post.floor !== 1 &&
      (post.authorId === viewer.id || boardModerator) &&
      post.state !== "deleted",
  }));
}

/** 主题详情；viewer 可为 null，只影响点赞 mine 与各层 canEdit/canDelete。 */
export async function getThreadDetail(
  id: string,
  viewer: SessionUser | null,
  postLimit = 50,
): Promise<ThreadDetail> {
  const row = await findThreadById(id, viewer?.id);
  if (!row) throw notFound("主题不存在");

  // 互不依赖的查询并发发出：原来逐条 await，每次打开主题要串行走完全部往返
  const [tagRows, rawPosts, boardModerator, bookmarked, grants] = await Promise.all([
    listTagsForThreads([id]),
    listPostsByThread(id, postLimit + 1),
    viewer ? canModerateBoard(viewer, row.boardId) : Promise.resolve(false),
    viewer ? isThreadBookmarked(viewer.id, id) : Promise.resolve(false),
    viewer ? listGrants(viewer.id) : Promise.resolve(null),
  ]);
  const hasMorePosts = rawPosts.length > postLimit;
  const postRows = hasMorePosts ? rawPosts.slice(0, postLimit) : rawPosts;
  const viewerPayload =
    viewer && grants
      ? {
          id: viewer.id,
          handle: viewer.handle,
          role: viewer.role,
          capabilities: capabilitiesOf(viewer, grants),
        }
      : null;
  const gateLocked =
    row.minTrustLevel > 0 &&
    !(
      viewer &&
      (viewer.trustLevel >= row.minTrustLevel || viewer.id === row.authorId || boardModerator)
    );

  if (gateLocked) {
    // 末位回复人只在门槛页显示（看不到楼层时的替代信息），正常路径不查
    const lastPosterName = (await listLastPostersForThreads([id]))[0]?.displayName ?? null;
    return {
      canModerate: boardModerator,
      bookmarked,
      minTrustLevel: row.minTrustLevel,
      gateLocked: true,
      lottery: null,
      poll: null,
      thread: toListItem(
        row,
        tagRows.map((tag) => ({ slug: tag.slug, name: tag.name })),
        lastPosterName,
      ),
      viewer: viewerPayload,
      posts: [],
      hasMorePosts: false,
      nextPostCursor: null,
    };
  }

  const [lottery, poll, hydrated] = await Promise.all([
    getLotteryPayload(row, viewer?.id ?? null),
    getPoll(id, viewer),
    hydratePosts(postRows, viewer, boardModerator),
  ]);

  return {
    canModerate: boardModerator,
    bookmarked,
    minTrustLevel: row.minTrustLevel,
    gateLocked: false,
    lottery,
    poll,
    thread: toListItem(
      row,
      tagRows.map((tag) => ({ slug: tag.slug, name: tag.name })),
    ),
    viewer: viewerPayload,
    posts: hydrated,
    hasMorePosts,
    nextPostCursor: hasMorePosts ? (postRows[postRows.length - 1]?.floor ?? null) : null,
  };
}

/** 分页加载主题楼层（支持只看楼主与正序/倒序）。 */
export async function getThreadPosts(
  id: string,
  viewer: SessionUser | null,
  options: { afterFloor?: number; limit?: number; authorOnly?: boolean; sort?: "asc" | "desc" } = {},
): Promise<ThreadPostsPage> {
  const row = await findThreadById(id);
  if (!row) throw notFound("主题不存在");
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  const sort = options.sort === "desc" ? "desc" : "asc";
  const rawPosts = await listPostsByThread(id, limit + 1, {
    afterFloor: options.afterFloor,
    sort,
    authorId: options.authorOnly ? row.authorId : undefined,
  });
  const hasMorePosts = rawPosts.length > limit;
  const postRows = hasMorePosts ? rawPosts.slice(0, limit) : rawPosts;
  const boardModerator = viewer ? await canModerateBoard(viewer, row.boardId) : false;

  return {
    posts: await hydratePosts(postRows, viewer, boardModerator),
    hasMorePosts,
    nextPostCursor: hasMorePosts ? (postRows[postRows.length - 1]?.floor ?? null) : null,
  };
}
/* ---------- 管理：主题状态 ---------- */

export interface ThreadStatusPatch {
  pinned?: boolean;
  featured?: boolean;
  locked?: boolean;
  archived?: boolean;
}

/** 改主题置顶/精华/锁定/归档；moderator 只管内容状态，locked 与 archived 互斥。 */
export async function patchThreadStatus(
  actor: SessionUser,
  threadId: string,
  patch: ThreadStatusPatch,
  ip: string | null,
): Promise<ThreadManageState> {
  if (patch.locked && patch.archived) {
    throw validationFailed("锁定与归档不能同时生效", [
      { field: "archived", message: "已锁定时不能再归档" },
    ]);
  }

  const before = await findThreadManageState(threadId);
  if (!before) throw notFound("主题不存在");

  // 先拿到主题所在的板块才知道该判哪一层权限：全站维护者放行，板块版主只放行自己的板块。
  await assertCanModerateBoard(actor, before.boardId);

  // 三个布尔位与一个枚举的组合：先算目标 status，再算两个布尔位。
  const nextStatus: "open" | "locked" | "archived" =
    patch.archived === true ? "archived" : patch.locked === true ? "locked" : patch.locked === false || patch.archived === false ? "open" : before.status;

  await updateThreadManageState(threadId, {
    status: nextStatus,
    ...(patch.pinned !== undefined ? { isPinned: patch.pinned } : {}),
    ...(patch.featured !== undefined ? { isFeatured: patch.featured } : {}),
  });

  await writeAudit({
    actorId: actor.id,
    action: "thread.status",
    targetType: "thread",
    targetId: threadId,
    before,
    after: {
      status: nextStatus,
      isPinned: patch.pinned ?? before.isPinned,
      isFeatured: patch.featured ?? before.isFeatured,
    },
    ip,
  });

  const after = await findThreadManageState(threadId);
  if (!after) throw notFound("主题不存在");
  return after;
}
/* ---------- 改标题 / 标签 ---------- */

export interface ThreadPatchInput {
  title?: string;
  tags?: string[];
  boardId?: string;
}

export interface ThreadPatchResult {
  id: string;
  title: string;
  tags: Array<{ slug: string; name: string }>;
}

/** 软删除主题：作者本人或板块维护者可为，维护者删他人主题须写审计。 */
export async function deleteThread(
  actor: SessionUser,
  threadId: string,
  ip: string | null,
): Promise<void> {
  const thread = await findThreadForEdit(threadId);
  if (!thread) throw notFound("主题不存在");

  const isModerator = await canModerateBoard(actor, thread.boardId);
  if (thread.authorId !== actor.id && !isModerator) {
    throw forbidden("只有作者或维护者可以删除主题");
  }

  await softDeleteThread(threadId);

  if (isModerator && thread.authorId !== actor.id) {
    await writeAudit({
      actorId: actor.id,
      action: "thread.delete",
      targetType: "thread",
      targetId: threadId,
      before: { title: thread.title },
      after: null,
      ip,
    });
  }
}

/** 改标题与标签：作者本人或维护者可为，长度上限在路由层 schema 按站点设置校验。 */
export async function patchThread(
  actor: SessionUser,
  threadId: string,
  input: ThreadPatchInput,
  ip: string | null,
): Promise<ThreadPatchResult> {
  const thread = await findThreadForEdit(threadId);
  if (!thread) throw notFound("主题不存在");

  const isModerator = await canModerateBoard(actor, thread.boardId);
  if (thread.authorId !== actor.id && !isModerator) {
    throw forbidden("只有作者或维护者可以改主题");
  }

  if (input.boardId !== undefined && input.boardId !== thread.boardId) {
    if (!isModerator || !(await canModerateBoard(actor, input.boardId))) {
      throw forbidden("只有目标与原板块的维护者可以移动主题");
    }
    const moved = await updateThreadBoard(threadId, input.boardId);
    if (!moved) throw notFound("目标板块不存在");
  }
  if (input.title !== undefined) {
    await updateThreadTitle(threadId, input.title, tokenizeForSearch(input.title));
  }
  if (input.tags !== undefined) {
    await replaceThreadTags(threadId, input.tags);
  }

  if (isModerator && thread.authorId !== actor.id) {
    await writeAudit({
      actorId: actor.id,
      action: "thread.update",
      targetType: "thread",
      targetId: threadId,
      before: { title: thread.title },
      after: {
        title: input.title ?? thread.title,
        tags: input.tags ?? null,
      },
      ip,
    });
  }

  const updated = await findThreadById(threadId);
  if (!updated) throw notFound("主题不存在");
  const tagRows = await listTagsForThreads([threadId]);

  return {
    id: threadId,
    title: updated.title,
    tags: tagRows.map((tag) => ({ slug: tag.slug, name: tag.name })),
  };
}
