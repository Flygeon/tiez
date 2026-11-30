import { z } from "zod";

/** 发帖与回复的输入契约，正文字段 bodyMd 是用户写的 Markdown 原文，HTML 由服务端渲染。 */

/** 长度相关的 schema 须在运行时按站点设置构造，改设置即刻生效。 */
export interface PostLimits {
  minPostLength: number;
  maxPostLength: number;
  maxTagsPerThread: number;
}

/** 标题：单行，不允许多段。长度按字符算，中文标题 80 字已经很长。 */
const titleRule = z
  .string()
  .trim()
  .min(4, "标题至少 4 个字符")
  .max(120, "标题最多 120 个字符")
  .regex(/^[^\n\r]+$/, "标题不能包含换行");

function bodyRule(limits: PostLimits) {
  return z
    .string()
    .trim()
    .min(limits.minPostLength, "正文至少 " + limits.minPostLength + " 个字符")
    .max(limits.maxPostLength, "正文最多 " + limits.maxPostLength + " 个字符");
}

/** 标签个数上限同理由设置决定；单个标签仍是 32 字。 */
function baseTagsRule(limits: PostLimits) {
  return z
    .array(z.string().trim().min(1).max(32))
    .max(limits.maxTagsPerThread, "最多选 " + limits.maxTagsPerThread + " 个标签");
}

/** 发帖标签不给即空数组；与 patch 区分「未给」和「给空数组」。 */
function tagsRule(limits: PostLimits) {
  return baseTagsRule(limits).default([]);
}

/** 主题类型。提问帖才允许采纳答案，公告只对维护者开放，投票帖带选项，抽奖帖由发帖人开奖。 */
export const THREAD_KINDS = ["discussion", "question", "announcement", "poll", "lottery"] as const;

export type ThreadKindValue = (typeof THREAD_KINDS)[number];

/** 投票结果的可见范围：公开、投完才可见、只有发帖人可见。 */
export const POLL_VISIBILITIES = ["public", "after_vote", "author_only"] as const;

export type PollVisibilityValue = (typeof POLL_VISIBILITIES)[number];

/** 单个选项：单行、去空白、60 字封顶（选项不是正文，太长会把投票卡撑变形）。 */
const pollOptionRule = z
  .string()
  .trim()
  .min(1, "投票选项不能为空")
  .max(60, "投票选项最多 60 个字符")
  .regex(/^[^\n\r]+$/, "投票选项不能包含换行");

/** 投票选项限 2–10 个，写死在 schema 里，不跟站点设置走。 */
const pollOptionsRule = z
  .array(pollOptionRule)
  .min(2, "投票至少要有 2 个选项")
  .max(10, "投票最多 10 个选项");

export function createThreadSchema(limits: PostLimits) {
  return z
    .object({
      boardId: z.string().uuid("板块不存在"),
      title: titleRule,
      bodyMd: bodyRule(limits),
      tags: tagsRule(limits),
      kind: z.enum(THREAD_KINDS).default("discussion"),
      pollOptions: pollOptionsRule.optional(),
      pollVisibility: z.enum(POLL_VISIBILITIES).default("public"),
      minTrustLevel: z.number().int().min(0).max(100).default(0),
      lotteryPrize: z.string().trim().min(1, "奖品名称不能为空").max(120, "奖品名称最多 120 字").optional(),
      lotteryWinnerCount: z.number().int().min(1).max(20).default(1),
    })
    .superRefine((value, ctx) => {
      if (value.kind === "lottery" && !value.lotteryPrize) {
        ctx.addIssue({ code: "custom", path: ["lotteryPrize"], message: "抽奖帖请填写奖品名称" });
      }
      // 选项属于投票帖：别的类型带选项要么是前端漏清状态，要么是手搓请求。
      if (value.kind !== "poll") {
        if (value.pollOptions !== undefined) {
          ctx.addIssue({ code: "custom", path: ["pollOptions"], message: "只有投票帖才能设置选项" });
        }
        if (value.pollVisibility !== "public") {
          ctx.addIssue({
            code: "custom",
            path: ["pollVisibility"],
            message: "只有投票帖才能设置计票方式",
          });
        }
        return;
      }

      if (!value.pollOptions) {
        ctx.addIssue({ code: "custom", path: ["pollOptions"], message: "投票帖需要至少 2 个选项" });
        return;
      }

      // 重复选项会在结果里出现两条一模一样的柱子，用户无法分辨，直接拒绝。
      const seen = new Set<string>();
      value.pollOptions.forEach((label, index) => {
        const key = label.toLowerCase();
        if (seen.has(key)) {
          ctx.addIssue({ code: "custom", path: ["pollOptions", index], message: "投票选项不能重复" });
        }
        seen.add(key);
      });
    });
}

export type CreateThreadInput = z.infer<ReturnType<typeof createThreadSchema>>;

/** 改标题 / 标签 / 移动板块：三字段均可选，但至少给一个，空请求应被拒。 */
export function patchThreadSchema(limits: PostLimits) {
  return z
    .object({
      title: titleRule.optional(),
      tags: baseTagsRule(limits).optional(),
      boardId: z.string().uuid("板块不存在").optional(),
    })
    .refine(
      (value) => value.title !== undefined || value.tags !== undefined || value.boardId !== undefined,
      {
        message: "没有要修改的内容",
      },
    );
}

export type PatchThreadInput = z.infer<ReturnType<typeof patchThreadSchema>>;

export function createPostSchema(limits: PostLimits) {
  return z.object({
    bodyMd: bodyRule(limits),
    /** 楼中楼：回复某一层。 */
    replyToId: z.string().uuid().nullish(),
    /** 引用块：把某一层的内容引进来。与 replyTo 可以同时存在。 */
    quotePostId: z.string().uuid().nullish(),
  });
}

export type CreatePostInput = z.infer<ReturnType<typeof createPostSchema>>;

export function updatePostSchema(limits: PostLimits) {
  return z.object({
    bodyMd: bodyRule(limits),
  });
}

export type UpdatePostInput = z.infer<ReturnType<typeof updatePostSchema>>;
