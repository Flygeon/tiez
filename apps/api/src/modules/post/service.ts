import { forbidden, locked as lockedError, notFound, suspended, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { canModerateBoard } from "../moderation/scope.ts";
import { renderMarkdown } from "../../lib/content.ts";
import { extractMentions } from "../../lib/mentions.ts";
import { tokenizeForSearch } from "../../lib/tokens.ts";
import { publishToUsers } from "../../lib/sse.ts";
import { fanoutForNewPost, fanoutForNewThread, subscribeOnParticipate } from "../notify/service.ts";
import { getSettings } from "../settings/service.ts";
import { capabilitiesOf } from "../auth/service.ts";
import { listGrants } from "../admin/privileges-repo.ts";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { threads } from "../../db/schema.ts";
import { getTrustLevelLimits, refreshTrustLevel, type TrustLevelLimits } from "../user/trust.ts";
import { evaluateAchievements, recordQuestProgress } from "../progression/service.ts";
import { findUserIdsByHandles, subscriberIds } from "../notify/repo.ts";
import { insertReport, setPostState } from "../moderation/repo.ts";
import { assertNoBlockedWords, assertReplyAllowed, reviewHit } from "./antispam.ts";
import {
  appendPost,
  createThreadWithFirstPost,
  findBoardById,
  findPostAuthorId,
  findPostBelongsToThread,
  findPostDetail,
  findPostForWrite,
  findThreadForWrite,
  listPostRevisions,
  setSolvedPost,
  softDeletePost,
  updatePostBody,
} from "./repo.ts";
import type { CreatePostInput, CreateThreadInput, UpdatePostInput } from "./schema.ts";

/** 发帖与回复的业务逻辑：权限判定全在这里，路由层只负责拆参数。 */

/** 正文长度按 sanitize 后的纯文本计，上下限来自站点设置（进程内 30 秒缓存）。 */
async function assertBodyLength(text: string): Promise<void> {
  const settings = await getSettings();
  const length = text.trim().length;

  if (length < settings.minPostLength) {
    throw validationFailed("正文至少 " + settings.minPostLength + " 个字符", [
      { field: "bodyMd", message: "正文太短" },
    ]);
  }
  if (length > settings.maxPostLength) {
    throw validationFailed("正文最多 " + settings.maxPostLength + " 个字符", [
      { field: "bodyMd", message: "正文太长" },
    ]);
  }
}

function assertCanWrite(user: SessionUser): void {
  if (user.status === "suspended") throw suspended("账号已被禁言，暂时不能发布内容");
  if (user.status === "deleted") throw forbidden("这个账号已注销");
}

/** 把 @handle 解析成真实用户 id（大小写不敏感），查不到的不返回。 */
async function resolveMentions(plainText: string): Promise<string[]> {
  const handles = extractMentions(plainText);
  if (handles.length === 0) return [];
  const rows = await findUserIdsByHandles(handles);
  return rows.map((row) => row.id);
}

export interface CreatedThread {
  threadId: string;
  threadNumber: number;
  postId: string;
  floor: number;
}

function assertContentLimits(bodyHtml: string, limits: TrustLevelLimits): void {
  if (limits.maxExternalLinks > 0) {
    const extLinks = (bodyHtml.match(/<a\b[^>]*href="https?:\/\//gi) ?? []).length;
    if (extLinks > limits.maxExternalLinks) {
      throw forbidden(`当前信任等级每帖最多包含 ${limits.maxExternalLinks} 个外部链接`);
    }
  }
  if (limits.maxImagesPerPost > 0) {
    const images = (bodyHtml.match(/<img\b/gi) ?? []).length;
    if (images > limits.maxImagesPerPost) {
      throw forbidden(`当前信任等级每帖最多包含 ${limits.maxImagesPerPost} 张图片`);
    }
  }
}

export async function createThread(
  user: SessionUser,
  input: CreateThreadInput,
): Promise<CreatedThread> {
  assertCanWrite(user);

  const board = await findBoardById(input.boardId);
  if (!board) throw notFound("板块不存在");

  // 公告是板块层面通知，只有具备 moderate 能力的人能发，不按角色名判断。
  if (input.kind === "announcement") {
    const caps = capabilitiesOf(user, await listGrants(user.id));
    if (!caps.includes("moderate")) throw forbidden("只有维护者可以发布公告");
  }

  const limits = await getTrustLevelLimits(user.trustLevel);
  if (input.kind === "lottery" && !limits.canCreateLottery) {
    throw forbidden("当前信任等级还不能发起抽奖");
  }
  if (input.minTrustLevel > limits.maxReadGateLevel) {
    throw forbidden(`当前信任等级最高只能设置 Lv ${limits.maxReadGateLevel} 阅读门槛`);
  }
  if (limits.postIntervalMinutes > 0) {
    const [latest] = await db
      .select({ createdAt: threads.createdAt })
      .from(threads)
      .where(eq(threads.authorId, user.id))
      .orderBy(desc(threads.createdAt))
      .limit(1);
    if (latest) {
      const elapsedMs = Date.now() - latest.createdAt.getTime();
      const minMs = limits.postIntervalMinutes * 60_000;
      if (elapsedMs < minMs) {
        const waitSec = Math.ceil((minMs - elapsedMs) / 1000);
        throw forbidden(`两次发主题需间隔 ${limits.postIntervalMinutes} 分钟，请 ${waitSec} 秒后再试`);
      }
    }
  }
  if (limits.dailyThreadLimit > 0) {
    const since = new Date(Date.now() - 86_400_000);
    const [cnt] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(threads)
      .where(and(eq(threads.authorId, user.id), gte(threads.createdAt, since)));
    if ((cnt?.total ?? 0) >= limits.dailyThreadLimit) {
      throw forbidden(`当前信任等级每天最多发布 ${limits.dailyThreadLimit} 篇主题`);
    }
  }

  const { html, text } = renderMarkdown(input.bodyMd);
  assertContentLimits(html, limits);
  await assertNoBlockedWords(input.title, text);

  // 渲染后为空（如整段都是被拦标签）即视为空内容，长度须按清洗后文本校验。
  await assertBodyLength(text);

  const created = await createThreadWithFirstPost({
    boardId: board.id,
    authorId: user.id,
    title: input.title,
    kind: input.kind,
    pollOptions: input.pollOptions,
    pollVisibility: input.pollVisibility,
    minTrustLevel: input.minTrustLevel,
    lotteryPrize: input.kind === "lottery" ? input.lotteryPrize : null,
    lotteryWinnerCount: input.kind === "lottery" ? input.lotteryWinnerCount : 1,
    bodyMd: input.bodyMd,
    bodyHtml: html,
    bodyText: text,
    titleTokens: tokenizeForSearch(input.title),
    bodyTokens: tokenizeForSearch(text),
    tagSlugs: input.tags,
  });

  void fanoutForNewThread({
    threadId: created.threadId,
    postId: created.postId,
    authorId: user.id,
    boardId: board.id,
    tagSlugs: input.tags,
  }).catch(() => {});

  // 首楼就是第一帖，统计已经变了；等级是纯函数算的，这里只负责触发重算。
  await refreshTrustLevel(user.id);
  await recordQuestProgress(user.id, "create_thread");
  await evaluateAchievements(user.id);

  return { threadId: created.threadId, threadNumber: created.threadNumber, postId: created.postId, floor: 1 };
}

export interface CreatedPost {
  id: string;
  floor: number;
  /** Markdown 原文，发完立刻可编辑而不用回查。 */
  bodyMd: string;
  bodyHtml: string;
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
  isThreadAuthor: boolean;
}

export async function createPost(
  user: SessionUser,
  threadId: string,
  input: CreatePostInput,
): Promise<CreatedPost> {
  assertCanWrite(user);

  const thread = await findThreadForWrite(threadId);
  if (!thread) throw notFound("主题不存在");

  // 锁定的主题可以读、可以投票，但不能再回复。这是「锁定」的全部含义。
  if (thread.status === "locked") throw lockedError("这个主题已锁定，不能再回复");
  if (thread.status === "archived") throw lockedError("这个主题已归档，不能再回复");

  const { html, text } = renderMarkdown(input.bodyMd);
  assertContentLimits(html, await getTrustLevelLimits(user.trustLevel));
  await assertBodyLength(text);

  // replyTo 与 quote 必须属于同一主题：跨主题引用会成为内容旁路。
  if (input.replyToId) {
    const ok = await findPostBelongsToThread(input.replyToId, threadId);
    if (!ok) throw validationFailed("被回复的楼层不属于这个主题");
  }
  if (input.quotePostId) {
    const ok = await findPostBelongsToThread(input.quotePostId, threadId);
    if (!ok) throw validationFailed("被引用的楼层不属于这个主题");
  }
  await assertNoBlockedWords(text);
  await assertReplyAllowed(user, text);

  const appended = await appendPost({
    threadId,
    authorId: user.id,
    bodyMd: input.bodyMd,
    bodyHtml: html,
    bodyText: text,
    replyToId: input.replyToId,
    quotePostId: input.quotePostId,
  });

  // 新成员命中待审词：楼层先隐藏，进举报队列等维护者放行，不发通知
  const hit = await reviewHit(user, text);
  if (hit) {
    await setPostState(appended.id, "hidden");
    await insertReport({
      reporterId: user.id,
      postId: appended.id,
      threadId,
      reason: "auto_review",
      detail: `新成员内容命中待审词「${hit}」`,
    });
  }

  const detail = await findPostDetail(appended.id);
  if (!detail) throw notFound("楼层创建后查不到，请刷新");

  /** 通知与订阅在事务提交后执行，失败不影响发帖结果。 */
  if (!hit) try {
    await subscribeOnParticipate(user.id, threadId);

    const replyToAuthorId = input.replyToId ? await findPostAuthorId(input.replyToId) : null;
    const mentioned = await resolveMentions(text);

    await fanoutForNewPost({
      threadId,
      threadAuthorId: thread.authorId,
      postId: appended.id,
      actorId: user.id,
      replyToAuthorId,
      mentionedUserIds: mentioned,
    });
  } catch {
    // 通知失败不上抛：发帖已成功，回滚会让用户重发而重复。
  }

  /** 新楼层只推给订阅者与主题作者，前端收到后只失效对应 ["thread", id] 缓存。 */
  try {
    const audience = new Set<string>(await subscriberIds(threadId, null));
    audience.add(thread.authorId);
    publishToUsers(
      [...audience],
      "post",
      {
        threadId,
        postId: appended.id,
        floor: appended.floor,
        author: {
          handle: user.handle,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
        },
      },
    );
  } catch {
    // 实时推送失败同样不影响发帖结果。
  }

  await refreshTrustLevel(user.id);
  await recordQuestProgress(user.id, "reply_post");
  await evaluateAchievements(user.id);

  return {
    id: detail.id,
    floor: detail.floor,
    bodyMd: detail.bodyMd,
    bodyHtml: detail.bodyHtml,
    createdAt: detail.createdAt.toISOString(),
    editedAt: detail.editedAt ? detail.editedAt.toISOString() : null,
    editCount: detail.editCount,
    author: {
      handle: detail.authorHandle,
      displayName: detail.authorDisplayName,
      avatarUrl: detail.authorAvatarUrl,
      role: detail.authorRole,
      trustLevel: detail.authorTrustLevel,
    },
    isThreadAuthor: detail.isThreadAuthor,
  };
}

export interface PostDetail {
  id: string;
  floor: number;
  bodyMd: string;
  bodyHtml: string;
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
  thread: { id: string; title: string };
  isThreadAuthor: boolean;
}

/** 单条楼层的公开详情，隐藏楼层与已删主题下的楼层一律按不存在处理。 */
export async function getPostById(postId: string): Promise<PostDetail> {
  const detail = await findPostDetail(postId);
  if (!detail || detail.state !== "visible") throw notFound("楼层不存在");

  const thread = await findThreadForWrite(detail.threadId);
  if (!thread) throw notFound("楼层不存在");

  return {
    id: detail.id,
    floor: detail.floor,
    bodyMd: detail.bodyMd,
    bodyHtml: detail.bodyHtml,
    createdAt: detail.createdAt.toISOString(),
    editedAt: detail.editedAt ? detail.editedAt.toISOString() : null,
    editCount: detail.editCount,
    author: {
      handle: detail.authorHandle,
      displayName: detail.authorDisplayName,
      avatarUrl: detail.authorAvatarUrl,
      role: detail.authorRole,
      trustLevel: detail.authorTrustLevel,
    },
    thread: { id: thread.id, title: thread.title },
    isThreadAuthor: detail.isThreadAuthor,
  };
}

export async function getPostRevisions(postId: string) {
  const detail = await findPostDetail(postId);
  if (!detail || detail.state !== "visible") throw notFound("楼层不存在");
  const thread = await findThreadForWrite(detail.threadId);
  if (!thread) throw notFound("楼层不存在");
  const rows = await listPostRevisions(postId);
  return {
    revisions: rows.map((row) => ({
      id: row.id,
      bodyMd: row.bodyMd,
      bodyHtml: row.bodyHtml,
      editor: { handle: row.editorHandle, displayName: row.editorDisplayName },
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

export async function editPost(
  user: SessionUser,
  postId: string,
  input: UpdatePostInput,
): Promise<{ id: string; editedAt: string; editCount: number }> {
  assertCanWrite(user);

  const post = await findPostForWrite(postId);
  if (!post) throw notFound("楼层不存在");
  if (post.state === "deleted") throw validationFailed("已删除的楼层不能编辑");
  if (post.state === "hidden") throw forbidden("这个楼层已被版主隐藏");

  // 只有作者本人能改；维护者要处置内容应该走「隐藏」，而不是偷偷改别人的话。
  if (post.authorId !== user.id) throw forbidden("只能编辑自己的楼层");

  const { html, text } = renderMarkdown(input.bodyMd);
  assertContentLimits(html, await getTrustLevelLimits(user.trustLevel));
  await assertBodyLength(text);
  await assertNoBlockedWords(text);

  // 编辑回填要的是用户原来写的 Markdown，不是渲染后的 HTML。
  await updatePostBody(postId, input.bodyMd, html, text, user.id);

  const detail = await findPostDetail(postId);
  if (!detail) throw notFound("楼层不存在");

  return {
    id: detail.id,
    editedAt: (detail.editedAt ?? new Date()).toISOString(),
    editCount: detail.editCount,
  };
}

export async function deletePost(user: SessionUser, postId: string): Promise<void> {
  const post = await findPostForWrite(postId);
  if (!post) throw notFound("楼层不存在");

  // 作者可删自己的，维护者可删任何人的 —— 板块版主只在自己板块里算维护者。
  const thread = await findThreadForWrite(post.threadId);
  if (!thread) throw notFound("主题不存在");
  if (post.authorId !== user.id && !(await canModerateBoard(user, thread.boardId))) {
    throw forbidden("只能删除自己的楼层");
  }

  // 首楼不能单独删，删主题须走 DELETE /threads/:id。
  if (post.floor === 1) {
    throw validationFailed("首楼不能单独删除，请删除整个主题");
  }

  await softDeletePost(postId, post.threadId);
}

/** 采纳答案：主题作者或维护者可为，目标楼层须属于本主题且未删除。 */
export async function markSolved(
  user: SessionUser,
  threadId: string,
  postId: string | null,
): Promise<void> {
  const thread = await findThreadForWrite(threadId);
  if (!thread) throw notFound("主题不存在");

  if (thread.authorId !== user.id && !(await canModerateBoard(user, thread.boardId))) {
    throw forbidden("只有主题作者或维护者可以采纳答案");
  }

  // 采纳是提问帖的专属动作。讨论帖、公告帖、投票帖里点「采纳」都是误触。
  if (thread.kind !== "question") throw validationFailed("只有提问帖可以采纳答案");

  if (postId === null) {
    await setSolvedPost(threadId, null);
    return;
  }

  const post = await findPostForWrite(postId);
  if (!post) throw notFound("楼层不存在");
  if (post.threadId !== threadId) throw validationFailed("这个楼层不属于该主题");
  if (post.state !== "visible") throw validationFailed("不能采纳已删除或已隐藏的楼层");
  if (post.floor === 1) throw validationFailed("不能采纳首楼");

  await setSolvedPost(threadId, postId);
}
