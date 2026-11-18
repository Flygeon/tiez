import { forbidden, locked as lockedError, notFound, suspended, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { canModerateBoard } from "../moderation/scope.ts";
import { sanitizeBody } from "../../lib/content.ts";
import { extractMentions } from "../../lib/mentions.ts";
import { tokenizeForSearch } from "../../lib/tokens.ts";
import { publishToUsers } from "../../lib/sse.ts";
import { fanoutForNewPost, subscribeOnParticipate } from "../notify/service.ts";
import { getSettings } from "../settings/service.ts";
import { capabilitiesOf } from "../auth/service.ts";
import { listGrants } from "../admin/privileges-repo.ts";
import { refreshTrustLevel } from "../user/trust.ts";
import { awardSafely } from "../currency/service.ts";
import { findUserIdsByHandles, subscriberIds } from "../notify/repo.ts";
import {
  appendPost,
  createThreadWithFirstPost,
  findBoardById,
  findPostAuthorId,
  findPostBelongsToThread,
  findPostDetail,
  findPostForWrite,
  findThreadForWrite,
  setSolvedPost,
  softDeletePost,
  updatePostBody,
} from "./repo.ts";
import type { CreatePostInput, CreateThreadInput, UpdatePostInput } from "./schema.ts";

/**
 * 发帖与回复的业务逻辑。
 *
 * 权限判定全部在这里，路由层不做判断 —— 路由只负责把 request 拆成参数。
 * 这样「谁能发主题」只有一处定义，加新入口时不会漏掉一条判断。
 */

/**
 * 正文长度。
 *
 * 判的是 sanitize 之后的纯文本长度，不是原始 HTML：只校验原始字符串的话，
 * 整段都是被拦掉的标签的输入也能通过长度检查（下面那条注释说的就是这个）。
 *
 * 上下限来自站点设置，所以每次都要读一次设置 —— 进程内有 30 秒缓存，
 * 不会因此多一条 SQL。
 */
async function assertBodyLength(text: string): Promise<void> {
  const settings = await getSettings();
  const length = text.trim().length;

  if (length < settings.minPostLength) {
    throw validationFailed("正文至少 " + settings.minPostLength + " 个字符", [
      { field: "bodyHtml", message: "正文太短" },
    ]);
  }
  if (length > settings.maxPostLength) {
    throw validationFailed("正文最多 " + settings.maxPostLength + " 个字符", [
      { field: "bodyHtml", message: "正文太长" },
    ]);
  }
}

function assertCanWrite(user: SessionUser): void {
  if (user.status === "suspended") throw suspended("账号已被禁言，暂时不能发布内容");
  if (user.status === "deleted") throw forbidden("这个账号已注销");
}

/**
 * 把正文里的 @handle 解析成真实用户 id。
 *
 * 只返回查得到的人：@一个不存在的名字不该在数据库里留一条指向 null 的通知。
 * 大小写不敏感（handle 的唯一索引建在 lower() 上）。
 */
async function resolveMentions(plainText: string): Promise<string[]> {
  const handles = extractMentions(plainText);
  if (handles.length === 0) return [];
  const rows = await findUserIdsByHandles(handles);
  return rows.map((row) => row.id);
}

export interface CreatedThread {
  threadId: string;
  postId: string;
  floor: number;
}

export async function createThread(
  user: SessionUser,
  input: CreateThreadInput,
): Promise<CreatedThread> {
  assertCanWrite(user);

  const board = await findBoardById(input.boardId);
  if (!board) throw notFound("板块不存在");

  // 公告是板块层面的通知，不是个人帖子：只有维护者能发。
  // 权限按「能力」而不是角色名判断，自定义权限组里给了 moderate 的人同样能发。
  if (input.kind === "announcement") {
    const caps = capabilitiesOf(user, await listGrants(user.id));
    if (!caps.includes("moderate")) throw forbidden("只有维护者可以发布公告");
  }

  const { html, text } = sanitizeBody(input.bodyHtml);

  // 清洗后如果什么都不剩（比如整段都是被拦掉的标签），说明提交的是空内容。
  // 这一步不能省：只校验原始字符串的话，纯标签的输入能通过长度检查。
  await assertBodyLength(text);

  const created = await createThreadWithFirstPost({
    boardId: board.id,
    authorId: user.id,
    title: input.title,
    kind: input.kind,
    pollOptions: input.pollOptions,
    pollVisibility: input.pollVisibility,
    bodyHtml: html,
    bodyText: text,
    titleTokens: tokenizeForSearch(input.title),
    bodyTokens: tokenizeForSearch(text),
    tagSlugs: input.tags,
  });

  // 首楼就是第一帖，统计已经变了；等级是纯函数算的，这里只负责触发重算。
  await refreshTrustLevel(user.id);

  // 加分放在内容落库之后，并且吞掉一切异常：积分系统坏了不该让发帖失败。
  const settings = await getSettings();
  await awardSafely({
    userId: user.id,
    amount: settings.earnOnThread,
    type: "thread_reward",
    referenceType: "thread",
    referenceId: created.threadId,
    description: "发布主题",
  });

  return { threadId: created.threadId, postId: created.postId, floor: 1 };
}

export interface CreatedPost {
  id: string;
  floor: number;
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
    title: string | null;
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

  const { html, text } = sanitizeBody(input.bodyHtml);
  await assertBodyLength(text);

  // replyTo / quote 都必须属于同一个主题：允许跨主题引用等于开了一个
  // 把别处楼层内容拉进来的旁路，而那个主题可能已经删了。
  if (input.replyToId) {
    const ok = await findPostBelongsToThread(input.replyToId, threadId);
    if (!ok) throw validationFailed("被回复的楼层不属于这个主题");
  }
  if (input.quotePostId) {
    const ok = await findPostBelongsToThread(input.quotePostId, threadId);
    if (!ok) throw validationFailed("被引用的楼层不属于这个主题");
  }

  const appended = await appendPost({
    threadId,
    authorId: user.id,
    bodyHtml: html,
    bodyText: text,
    replyToId: input.replyToId,
    quotePostId: input.quotePostId,
  });

  const detail = await findPostDetail(appended.id);
  if (!detail) throw notFound("楼层创建后查不到，请刷新");

  /**
   * 通知与订阅在事务提交之后做，而且失败不影响发帖结果。
   *
   * 「帖子发出去了但通知没到」比「帖子发不出去」轻得多 ——
   * 把通知塞进同一个事务，等于让一个可以重试的副作用决定主操作成败。
   */
  try {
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
    // 通知链路的失败不上抛：发帖本身已经成功，回滚会让用户重发一遍，
    // 那才是真的重复数据。下一次刷新时收件箱会自然对齐。
  }

  /**
   * 新楼层的实时推送。
   *
   * 推给「正在看这条主题的人」，而不是全站 —— 后者会让一个安静的小论坛里
   * 每发一帖都惊动所有连接。收件人 = 订阅者 + 主题作者，与通知的收件人一致。
   * 前端收到后只失效对应 ["thread", id] 的缓存，不会重排整个列表。
   */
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
        // 刚发的楼层不回查头衔：这一层马上会被详情响应覆盖，多查一次只是多一次往返。
        author: {
          handle: user.handle,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
          title: null,
        },
      },
    );
  } catch {
    // 实时推送失败同样不影响发帖结果。
  }

  await refreshTrustLevel(user.id);

  const awardSettings = await getSettings();
  await awardSafely({
    userId: user.id,
    amount: awardSettings.earnOnReply,
    type: "reply_reward",
    referenceType: "post",
    referenceId: detail.id,
    description: "发表回复",
  });

  return {
    id: detail.id,
    floor: detail.floor,
    bodyHtml: detail.bodyHtml,
    createdAt: detail.createdAt.toISOString(),
    editedAt: detail.editedAt ? detail.editedAt.toISOString() : null,
    editCount: detail.editCount,
    author: {
      handle: detail.authorHandle,
      displayName: detail.authorDisplayName,
      avatarUrl: detail.authorAvatarUrl,
      title: detail.authorTitle,
      role: detail.authorRole,
      trustLevel: detail.authorTrustLevel,
    },
    isThreadAuthor: detail.isThreadAuthor,
  };
}

export interface PostDetail {
  id: string;
  floor: number;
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
    title: string | null;
  };
  thread: { id: string; title: string };
  isThreadAuthor: boolean;
}

/**
 * 单条楼层的公开详情。
 *
 * 存在的意义是「让楼层能独立成立」：通知、举报、引用都可以直接给出一个
 * 可打开的地址，而不是要求读者先滚到第 37 楼。
 *
 * 隐藏的楼层与已删主题下的楼层一律当作不存在 —— 两者的区别对读者没有意义，
 * 而区分它们反而会泄露「这里曾经有一条被隐藏的回复」。
 */
export async function getPostById(postId: string): Promise<PostDetail> {
  const detail = await findPostDetail(postId);
  if (!detail || detail.state !== "visible") throw notFound("楼层不存在");

  const thread = await findThreadForWrite(detail.threadId);
  if (!thread) throw notFound("楼层不存在");

  return {
    id: detail.id,
    floor: detail.floor,
    bodyHtml: detail.bodyHtml,
    createdAt: detail.createdAt.toISOString(),
    editedAt: detail.editedAt ? detail.editedAt.toISOString() : null,
    editCount: detail.editCount,
    author: {
      handle: detail.authorHandle,
      displayName: detail.authorDisplayName,
      avatarUrl: detail.authorAvatarUrl,
      title: detail.authorTitle,
      role: detail.authorRole,
      trustLevel: detail.authorTrustLevel,
    },
    thread: { id: thread.id, title: thread.title },
    isThreadAuthor: detail.isThreadAuthor,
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

  const { html, text } = sanitizeBody(input.bodyHtml);
  await assertBodyLength(text);

  await updatePostBody(postId, html, text, user.id);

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

  // 首楼不能单独删：它是主题的正文，删了主题就成了一句标题带一串回复。
  // 要删就删整个主题，那得走 DELETE /threads/:id。
  if (post.floor === 1) {
    throw validationFailed("首楼不能单独删除，请删除整个主题");
  }

  await softDeletePost(postId, post.threadId);
}

/**
 * 采纳答案。
 *
 * 谁可以采纳：主题作者（挑出解决自己问题的那一层），或者维护者（代为整理）。
 * 被采纳的楼层必须属于这个主题、且没有被删除。
 */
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
