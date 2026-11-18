import { clampLimit, decodeCursor, encodeCursor } from "../../lib/cursor.ts";
import { tokenizeForSearch } from "../../lib/tokens.ts";
import { forbidden, notFound, validationFailed } from "../../lib/errors.ts";
import { writeAudit } from "../moderation/repo.ts";
import { assertCanModerateBoard, canModerateBoard } from "../moderation/scope.ts";
import type { SessionUser } from "../../lib/session.ts";
import { capabilitiesOf } from "../auth/service.ts";
import { listGrants } from "../admin/privileges-repo.ts";
import { getPoll, type PollPayload } from "../poll/service.ts";
import { summarizeReactions } from "../reaction/repo.ts";
import { listRewardsForPosts } from "../currency/repo.ts";
import {
  findThreadById,
  findThreadForEdit,
  listPostsByThread,
  listTagsForThreads,
  findThreadManageState,
  listThreads,
  replaceThreadTags,
  softDeleteThread,
  updateThreadManageState,
  updateThreadTitle,
  type ThreadListRow,
  type ThreadManageState,
  type ThreadSort,
} from "./repo.ts";

export interface ThreadListItem {
  id: string;
  title: string;
  status: "open" | "locked" | "archived";
  /** 讨论 / 提问 / 公告 / 投票。 */
  kind: "discussion" | "question" | "announcement" | "poll";
  isPinned: boolean;
  isFeatured: boolean;
  isSolved: boolean;
  /**
   * 被采纳楼层的 id。isSolved 是它的派生结果（非 null 即已解决），
   * 两个都给：只要布尔值的地方不必知道楼层，要标出最佳答案的地方必须有 id。
   */
  solvedPostId: string | null;
  postCount: number;
  viewCount: number;
  lastPostedAt: string;
  createdAt: string;
  board: { slug: string; name: string };
  author: { handle: string; displayName: string; avatarUrl: string | null; title: string | null };
  tags: Array<{ slug: string; name: string }>;
}

function toListItem(row: ThreadListRow, tagRows: Array<{ slug: string; name: string }>): ThreadListItem {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    kind: row.kind,
    isPinned: row.isPinned,
    isFeatured: row.isFeatured,
    isSolved: row.isSolved,
    solvedPostId: row.solvedPostId,
    postCount: row.postCount,
    viewCount: row.viewCount,
    // 时间统一转成 ISO 8601 UTC 字符串。直接返回 Date 对象会被 JSON.stringify
    // 序列化成同样的格式，但那依赖调用方恰好没改序列化器——显式转一次更稳。
    lastPostedAt: row.lastPostedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    board: { slug: row.boardSlug, name: row.boardName },
    author: {
      handle: row.authorHandle,
      displayName: row.authorDisplayName,
      avatarUrl: row.authorAvatarUrl,
      title: row.authorTitle,
    },
    tags: tagRows.map((tag) => ({ slug: tag.slug, name: tag.name })),
  };
}

const VALID_SORTS: ThreadSort[] = ["recent", "newest", "most_replied"];

function parseSort(raw: string | undefined): ThreadSort {
  if (!raw) return "recent";
  if ((VALID_SORTS as string[]).includes(raw)) return raw as ThreadSort;
  throw validationFailed(`排序方式只能是 ${VALID_SORTS.join(" / ")}`);
}

export interface ThreadListQuery {
  board?: string;
  sort?: string;
  filter?: string;
  cursor?: string;
  limit?: string;
}

export async function getThreads(query: ThreadListQuery): Promise<{
  threads: ThreadListItem[];
  nextCursor: string | null;
}> {
  const sort = parseSort(query.sort);
  const limit = clampLimit(query.limit);

  // cursor 里必须记着「这是哪个排序的游标」。切换排序后继续用旧游标，
  // 断点字段的类型都对不上（时间戳 vs 回复数），必须拒绝而不是猜。
  let after: { key: string; id: string } | undefined;
  if (query.cursor) {
    after = decodeCursor(query.cursor);
  }

  const featuredOnly = query.filter === "featured";
  const solvedOnly = query.filter === "solved";
  if (query.filter && !featuredOnly && !solvedOnly && query.filter !== "all") {
    throw validationFailed("筛选条件只能是 all / featured / solved");
  }

  const { rows, nextCursor } = await listThreads({
    boardSlug: query.board,
    sort,
    featuredOnly,
    solvedOnly,
    after,
    limit,
  });

  const tagRows = await listTagsForThreads(rows.map((row) => row.id));
  const tagsByThread = new Map<string, Array<{ slug: string; name: string }>>();
  for (const tag of tagRows) {
    const bucket = tagsByThread.get(tag.threadId);
    if (bucket) bucket.push({ slug: tag.slug, name: tag.name });
    else tagsByThread.set(tag.threadId, [{ slug: tag.slug, name: tag.name }]);
  }

  return {
    threads: rows.map((row) => toListItem(row, tagsByThread.get(row.id) ?? [])),
    nextCursor: nextCursor ? encodeCursor(nextCursor) : null,
  };
}

export interface ThreadDetail {
  thread: ThreadListItem;
  /**
   * 当前登录者在这个板块里的维护权。
   *
   * 不能只按角色算：板块版主（board_moderators 里有一行的人）角色仍是 member。
   * 前端据此决定显示不显示管理按钮 —— 这是展示位，不是安全边界。
   */
  canModerate: boolean;
  posts: Array<{
    id: string;
    floor: number;
    bodyHtml: string;
    state: string;
    isThreadAuthor: boolean;
    createdAt: string;
    editedAt: string | null;
    editCount: number;
    author: {
      handle: string;
      displayName: string;
      avatarUrl: string | null;
      role: string;
      trustLevel: number;
      title: string | null;
    };
    replyTo: { id: string; floor: number; handle: string } | null;
    quote: { id: string; floor: number; handle: string; bodyText: string } | null;
    /** 点赞数；viewerId 为 null（未登录）时 mine 恒为 false。 */
    reaction: { count: number; mine: boolean };
    /** 当前登录者是否可以编辑/删除这一层（作者本人或维护者）。 */
    canEdit: boolean;
    canDelete: boolean;
    /**
     * 这一层收到的打赏，最新在前。
     *
     * 与楼层一起返回而不是另开一个接口：一屏楼层的打赏加起来也就几条，
     * 逐层再发一次请求会让主题页开头瞬间发出十几个请求。
     */
    rewards: Array<{
      id: string;
      amount: number;
      currencyCode: string;
      message: string | null;
      fromHandle: string;
      createdAt: string;
    }>;
  }>;
  /**
   * 投票数据。只有投票帖有，其余类型为 null。
   *
   * 票数每次读取时现算：投票是低频写、读取时 join 一次比维护计数器更省心，
   * 也不会出现「计数器与票行不一致」这种只能靠定时任务擦屁股的状态。
   */
  poll: PollPayload | null;
  /** 当前登录者的身份，未登录为 null。前端据此决定显隐，真正的判定仍在服务端。 */
  viewer: {
    id: string;
    handle: string;
    role: string;
    capabilities: string[];
  } | null;
}

/**
 * 主题详情。
 *
 * viewer 从会话里来，可能是 null（未登录）。它只影响三件事：
 * 点赞的 mine、每层的 canEdit / canDelete。正文内容对所有人生成，
 * 因为「谁能改」是按钮显隐的问题，不是能否看见的问题。
 */
export async function getThreadDetail(
  id: string,
  viewer: SessionUser | null,
  postLimit = 50,
): Promise<ThreadDetail> {
  const row = await findThreadById(id);
  if (!row) throw notFound("主题不存在");

  const tagRows = await listTagsForThreads([id]);
  const postRows = await listPostsByThread(id, postLimit);

  // 点赞一次性批量取回，不按楼层逐个 count。
  const reactionMap = await summarizeReactions(
    postRows.map((post) => post.id),
    viewer?.id ?? null,
  );

  // 打赏也是一次批量取回：每层各查一次的话，50 层的主题就是 50 次往返。
  const rewardRows = await listRewardsForPosts(postRows.map((post) => post.id));
  const rewardMap = new Map<string, typeof rewardRows>();
  for (const item of rewardRows) {
    const bucket = rewardMap.get(item.postId);
    if (bucket) bucket.push(item);
    else rewardMap.set(item.postId, [item]);
  }

  const boardModerator = viewer ? await canModerateBoard(viewer, row.boardId) : false;

  return {
    canModerate: boardModerator,
    poll: await getPoll(id, viewer),
    thread: toListItem(
      row,
      tagRows.map((tag) => ({ slug: tag.slug, name: tag.name })),
    ),
    viewer: viewer
      ? {
          id: viewer.id,
          handle: viewer.handle,
          role: viewer.role,
          capabilities: capabilitiesOf(viewer, await listGrants(viewer.id)),
        }
      : null,
    posts: postRows.map((post) => ({
      id: post.id,
      floor: post.floor,
      // 被治理屏蔽的楼层对读者只返回空正文，楼层号保留——
      // 直接不返回会让楼层号出现空洞，读者会以为内容丢了。
      bodyHtml: post.state === "visible" ? post.bodyHtml : "",
      state: post.state,
      isThreadAuthor: post.isThreadAuthor,
      createdAt: post.createdAt.toISOString(),
      editedAt: post.editedAt ? post.editedAt.toISOString() : null,
      editCount: post.editCount,
      author: {
        handle: post.authorHandle,
        displayName: post.authorDisplayName,
        avatarUrl: post.authorAvatarUrl,
        title: post.authorTitle,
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
      // 首楼不能单独删（删主题是另一条路径），所以 canDelete 对首楼恒为 false。
      canEdit: viewer !== null && post.authorId === viewer.id && post.state === "visible",
      canDelete:
        viewer !== null &&
        post.floor !== 1 &&
        (post.authorId === viewer.id || boardModerator) &&
        post.state !== "deleted",
    })),
  };
}
/* ---------- 管理：主题状态 ---------- */

export interface ThreadStatusPatch {
  pinned?: boolean;
  featured?: boolean;
  locked?: boolean;
  archived?: boolean;
}

/**
 * 改主题的置顶 / 精华 / 锁定 / 归档。
 *
 * 权限边界：moderator 只能管「内容状态」（置顶/精华/锁定/归档），
 * 这些都可逆、也都写在审计里。真正不可逆的动作（删帖、删号）走别的路径。
 *
 * `locked` 与 `archived` 都写进同一个 status 字段，所以不能同时为真 ——
 * 同时传两个会得到 422，而不是「后者覆盖前者」那种说不清的结果。
 */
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
}

export interface ThreadPatchResult {
  id: string;
  title: string;
  tags: Array<{ slug: string; name: string }>;
}

/**
 * 软删除主题（spec 6.2 的 DELETE /threads/:id）。
 *
 * 权限：作者本人或该板块的维护者。删除是「这件事不该继续存在」的判断，
 * 与锁定/归档不同 —— 后者是管理动作，前者可能是作者自己的决定，
 * 所以作者不必求人。
 *
 * 维护者删别人的主题要写审计：删掉的内容谁也读不到了，
 * 事后要能回答「是谁、什么时候」。作者删自己的不写，理由同 patchThread。
 */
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

/**
 * 改标题与标签（spec 6.2 的 PATCH /threads/:id）。
 *
 * 权限：作者本人或维护者及以上。这里只管「谁能改」，不管「能改成什么」——
 * 长度与个数上限在路由层的 patchThreadSchema 里（它依赖站点设置，只有那里拿得到）。
 *
 * 作者改自己的主题不写审计：那是日常编辑，不是管理动作，写进去只会把
 * 审计日志变成流水账。维护者改别人的主题要写 —— 那才是需要事后追问的行为。
 */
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
