import { forbidden, locked, notFound, suspended, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { capabilitiesOf } from "../auth/service.ts";
import { listGrants } from "../admin/privileges-repo.ts";
import { findThreadForWrite } from "../post/repo.ts";
import { findMyVote, findPollOption, findPollThreadMeta, listPollOptions, upsertVote } from "./repo.ts";

export type PollVisibility = "public" | "after_vote" | "author_only";

export interface PollPayload {
  /** votes 为 null 表示当前查看者看不到票数，前端据此不渲染数字与进度条。 */
  options: Array<{ id: string; label: string; votes: number | null }>;
  totalVotes: number | null;
  /** 当前登录者投的选项；未登录或没投过为 null。 */
  myOptionId: string | null;
  visibility: PollVisibility;
  /** 票数是否已对当前查看者公开。 */
  revealed: boolean;
}

/**
 * 读取投票。非投票帖、或投票帖没有任何选项时返回 null，前端据此不渲染投票卡片。
 *
 * 注意「主题存在但还没选项」这种情况只会出现在建帖事务失败后的残骸里，
 * 返回 null 比返回一个空投票更诚实。
 */
export async function getPoll(
  threadId: string,
  viewer: SessionUser | null,
): Promise<PollPayload | null> {
  const options = await listPollOptions(threadId);
  if (options.length === 0) return null;

  const meta = await findPollThreadMeta(threadId);
  if (!meta) return null;

  const viewerId = viewer?.id ?? null;
  const myOptionId = viewerId ? await findMyVote(threadId, viewerId) : null;

  // 拥有「查看非公开投票」能力的人，等同于发帖人本人：这是后台给的一把钥匙，
  // 不是投票者之间的差别待遇，所以只在 author_only 这一档上生效。
  const canViewHidden = viewer
    ? capabilitiesOf(viewer, await listGrants(viewer.id)).includes("view_hidden_poll")
    : false;

  /**
   * 什么时候给票数：
   * - public：任何人随时可见；
   * - after_vote：投过票的人可见，没投的人只看到选项；
   * - author_only：只有发帖人可见，投票者自己投完也不知道结果。
   */
  const revealed =
    meta.visibility === "public" ||
    (meta.visibility === "after_vote" && myOptionId !== null) ||
    (meta.visibility === "author_only" &&
      (canViewHidden || (viewerId !== null && viewerId === meta.authorId)));

  const totalVotes = options.reduce((sum, option) => sum + option.votes, 0);

  return {
    options: revealed ? options : options.map((option) => ({ ...option, votes: null })),
    totalVotes: revealed ? totalVotes : null,
    myOptionId,
    visibility: meta.visibility,
    revealed,
  };
}

/**
 * 投票 / 改票，返回最新的投票快照。
 *
 * 校验三件事：这是投票帖、帖子还开着、选项属于这个主题。
 * 「一人一票」由唯一索引保证，这里不再先查后写 —— 先查后写在并发下仍会撞索引。
 */
export async function castVote(
  user: SessionUser,
  threadId: string,
  optionId: string,
): Promise<PollPayload> {
  if (user.status === "suspended") throw suspended("账号已被禁言，暂时不能投票");
  if (user.status === "deleted") throw forbidden("这个账号已注销");

  const thread = await findThreadForWrite(threadId);
  if (!thread) throw notFound("主题不存在");
  if (thread.kind !== "poll") throw validationFailed("这不是投票帖");
  if (thread.status !== "open") throw locked("主题已锁定，不能再投票");

  const option = await findPollOption(threadId, optionId);
  if (!option) throw validationFailed("这个选项不属于该投票");

  await upsertVote(threadId, optionId, user.id);

  const poll = await getPoll(threadId, user);
  if (!poll) throw notFound("投票不存在");
  return poll;
}