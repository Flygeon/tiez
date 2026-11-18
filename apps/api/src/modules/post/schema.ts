import { z } from "zod";

/**
 * 发帖与回复的输入契约。
 *
 * 正文字段叫 bodyHtml 而不是 bodyMd：设计系统的 RichTextEditor 交给我们的
 * 就是 HTML（TipTap 的 getHTML()），中间再转一道 Markdown 只会丢掉对齐、
 * 高亮这类它本来支持的东西。库里仍然存 body_md 那一列（改名成本高且
 * 未来可能接真 Markdown 编辑器），这一版写进去的是同一份 HTML 的副本。
 */

/**
 * 长度相关的那几条现在来自站点设置，所以 schema 必须在运行时构造。
 *
 * 原来是模块级的 const —— 那时「正文最多 6 万字」是写死的，改不了。
 * 现在同一个进程里每请求构造一次三个 zod 对象，成本可以忽略；
 * 换来的是一条设置改完立刻生效，而不是「重启后生效」。
 */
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

/**
 * 发帖时的标签：不给就是空数组。
 *
 * 与 patchThreadSchema 分开写，是因为那边「没给」和「给空数组」是两件事 ——
 * 前者表示「别动标签」，后者表示「把标签全删掉」。默认值会把这两个混成一个。
 */
function tagsRule(limits: PostLimits) {
  return baseTagsRule(limits).default([]);
}

/** 主题类型。提问帖才允许采纳答案，公告只对维护者开放，投票帖带选项。 */
export const THREAD_KINDS = ["discussion", "question", "announcement", "poll"] as const;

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

/**
 * 投票选项。
 *
 * 2 到 10 个：一个选项的投票没有意义，十个以上在手机上要滚很久。
 * 这两条上限写死在 schema 里，不跟站点设置走 —— 它是 UI 约束，不是运营参数。
 */
const pollOptionsRule = z
  .array(pollOptionRule)
  .min(2, "投票至少要有 2 个选项")
  .max(10, "投票最多 10 个选项");

export function createThreadSchema(limits: PostLimits) {
  return z
    .object({
      boardId: z.string().uuid("板块不存在"),
      title: titleRule,
      bodyHtml: bodyRule(limits),
      tags: tagsRule(limits),
      kind: z.enum(THREAD_KINDS).default("discussion"),
      pollOptions: pollOptionsRule.optional(),
      pollVisibility: z.enum(POLL_VISIBILITIES).default("public"),
    })
    .superRefine((value, ctx) => {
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

/**
 * 改标题 / 标签（PATCH /threads/:id）。
 *
 * 两个字段都可选，但至少要给一个：空请求应当被拒，而不是返回 200 让人以为改成功了。
 */
export function patchThreadSchema(limits: PostLimits) {
  return z
    .object({
      title: titleRule.optional(),
      tags: baseTagsRule(limits).optional(),
    })
    .refine((value) => value.title !== undefined || value.tags !== undefined, {
      message: "没有要修改的内容",
    });
}

export type PatchThreadInput = z.infer<ReturnType<typeof patchThreadSchema>>;

export function createPostSchema(limits: PostLimits) {
  return z.object({
    bodyHtml: bodyRule(limits),
    /** 楼中楼：回复某一层。 */
    replyToId: z.string().uuid().nullish(),
    /** 引用块：把某一层的内容引进来。与 replyTo 可以同时存在。 */
    quotePostId: z.string().uuid().nullish(),
  });
}

export type CreatePostInput = z.infer<ReturnType<typeof createPostSchema>>;

export function updatePostSchema(limits: PostLimits) {
  return z.object({
    bodyHtml: bodyRule(limits),
  });
}

export type UpdatePostInput = z.infer<ReturnType<typeof updatePostSchema>>;
