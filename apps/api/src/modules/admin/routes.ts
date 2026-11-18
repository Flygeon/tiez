import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth/routes.ts";
import {
  exportSettings,
  getSettingsPayload,
  importSettings,
  updateSettings,
} from "../settings/service.ts";
import { assertAdminPrivilege, privilegeForPath } from "./privileges.ts";
import { getPrivileges, setPrivileges } from "./privileges-service.ts";
import {
  createGroup,
  deleteGroup,
  getGroupMembers,
  getGroups,
  setGroupMembers,
  updateGroup,
} from "./groups-service.ts";
import { createTitle, deleteTitle, getTitles, updateTitle } from "./titles-service.ts";
import {
  createTrustRule,
  deleteTrustRule,
  listTrustRules,
  updateTrustRule,
} from "./trust-service.ts";
import {
  adjustBalance,
  createCurrency,
  createTier,
  deleteCurrency,
  deleteTier,
  listCurrenciesAdmin,
  listTiersAdmin,
  listTransactionsAdmin,
  updateCurrency,
  updateTier,
} from "./currency-service.ts";
import {
  createInvitation,
  deleteAccount,
  getAuditOverview,
  deleteBoard,
  getBoardModerators,
  getBoards,
  getInvitations,
  getTags,
  getUsers,
  mergeTag,
  patchBoard,
  patchTag,
  postBoard,
  pruneAudit,
  resetUserPassword,
  revokeInvitationCode,
  setBoardModerators,
  setUserRole,
  setUserSuspension,
} from "./service.ts";

const roleSchema = z.object({ role: z.enum(["member", "veteran", "moderator", "admin"]) });

const currencyWriteSchema = z.object({
  code: z.string().trim().min(2).max(20),
  name: z.string().trim().min(1, "货币名称不能为空").max(50),
  symbol: z.string().trim().max(10).nullable().optional(),
  initialBalance: z.number().int().min(0).max(1_000_000).optional(),
  position: z.number().int().min(0).max(1000).optional(),
});

const currencyPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(50).optional(),
    symbol: z.string().trim().max(10).nullable().optional(),
    initialBalance: z.number().int().min(0).max(1_000_000).optional(),
    position: z.number().int().min(0).max(1000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "没有要修改的内容");

const adjustSchema = z.object({
  userId: z.string().uuid("成员不存在"),
  currencyCode: z.string().trim().min(1).max(20),
  amount: z.number().int().min(-1_000_000).max(1_000_000),
  reason: z.string().trim().max(200).optional(),
});

const tierSchema = z.object({
  level: z.number().int().min(1).max(100),
  name: z.string().trim().min(1, "等级名称不能为空").max(24),
  minEarned: z.number().int().min(0).max(10_000_000),
  color: z.enum(["neutral", "primary", "info", "success", "warning"]).optional(),
});

const tierPatchSchema = tierSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, "没有要修改的内容");

const adminTxQuerySchema = z.object({
  currencyCode: z.string().trim().max(20).optional(),
  type: z.string().trim().max(32).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

const slugRule = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{1,31}$/, "标识只能是小写字母、数字与连字符");

const groupCreateSchema = z.object({
  slug: slugRule,
  name: z.string().trim().min(1).max(32),
  description: z.string().trim().max(200).optional(),
  permissions: z.array(z.string()).max(20).optional(),
});

const groupPatchSchema = groupCreateSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, "没有要修改的内容");

const groupMembersSchema = z.object({
  userIds: z.array(z.string().uuid("成员不存在")).max(500),
});

const titleCreateSchema = z.object({
  slug: slugRule,
  name: z.string().trim().min(1).max(24),
  description: z.string().trim().max(120).nullable().default(null),
  minPosts: z.number().int().min(0).max(1000000).default(0),
  minLikes: z.number().int().min(0).max(1000000).default(0),
  minDays: z.number().int().min(0).max(36500).default(0),
  priority: z.number().int().min(0).max(1000).default(0),
  isActive: z.boolean().default(true),
});

const titlePatchSchema = titleCreateSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, "没有要修改的内容");

const boardCreateSchema = z.object({
  slug: z.string().trim().min(2).max(32),
  name: z.string().trim().min(1).max(64),
  summary: z.string().trim().max(500).optional(),
  position: z.number().int().min(0).max(9999).optional(),
});

const boardModeratorsSchema = z.object({
  userIds: z.array(z.string().uuid("成员不存在")).max(50),
});

const boardPatchSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  summary: z.string().trim().max(500).nullable().optional(),
  position: z.number().int().min(0).max(9999).optional(),
});

/** 设置项的值类型由 catalog 决定，这里不重复声明 —— 声明两遍就会有两套规则。 */
const settingsSchema = z.object({
  values: z.record(z.string(), z.unknown()),
});

const grantsSchema = z.object({ grants: z.array(z.string()) });

const suspensionSchema = z.object({ suspended: z.boolean() });

/**
 * 邀请码创建。maxUses = 0 表示不限次数，与数据库默认值 1 是两回事，所以显式可选。
 * expiresInDays 传 null 表示永不过期（与「不传」同义，写出来更清楚）。
 */
const invitationCreateSchema = z.object({
  note: z.string().trim().max(200, "备注最多 200 个字符").optional(),
  maxUses: z.number().int().min(0).max(1000).optional(),
  expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
});

/**
 * 标签改名。slug 与 name 都可选，但至少给一个 —— 空请求返回 200 会让人以为改成功了。
 * slug 限制为小写字母数字与连字符，与板块同一套形状，避免出现不能进 URL 的字符。
 */
const tagPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(32).optional(),
    slug: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9-]{0,31}$/, "slug 只能用小写字母、数字与连字符")
      .optional(),
  })
  .refine((value) => value.name !== undefined || value.slug !== undefined, {
    message: "没有要修改的内容",
  });

const tagMergeSchema = z.object({ targetId: z.string().uuid("目标标签不存在") });

/**
 * 管理后台端点。
 *
 * 两层判定：
 *   1. 本插件挂的 preHandler 按「路由 → 权限」统一拦一道（未登记的路由 fail-closed）；
 *   2. service 里再按各自权限判一次。
 *
 * 为什么两层都留：钩子是唯一的放行点，但它依赖「路由前缀能正确映射到权限」；
 * 一旦有人把某个后台接口挂到别的插件下，钩子就管不到了。service 里的判定
 * 跟着函数走，换个入口也仍然在。
 */
export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", async (request) => {
    const user = await requireUser(request);
    const path = request.url.split("?")[0] ?? "";
    const privilege = privilegeForPath(path);

    if (privilege === null) {
      // 没有登记的后台路由：只有拿着最高那项权限的人能进。漏登记不是放行，是收紧。
      await assertAdminPrivilege(user, "admin:privileges");
      return;
    }

    await assertAdminPrivilege(user, privilege);
  });

  app.get<{ Querystring: { q?: string; role?: string; status?: string; offset?: string; limit?: string } }>(
    "/api/admin/users",
    async (request) => {
      const user = await requireUser(request);
      return getUsers(user, request.query);
    },
  );

  app.put<{ Params: { id: string } }>("/api/admin/users/:id/role", async (request) => {
    const user = await requireUser(request);
    const input = roleSchema.parse(request.body);
    return setUserRole(user, request.params.id, input.role, request.ip);
  });

  app.put<{ Params: { id: string } }>("/api/admin/users/:id/suspension", async (request) => {
    const user = await requireUser(request);
    const input = suspensionSchema.parse(request.body);
    return setUserSuspension(user, request.params.id, input.suspended, request.ip);
  });

  app.post<{ Params: { id: string } }>("/api/admin/users/:id/password-reset", async (request) => {
    const user = await requireUser(request);
    return resetUserPassword(user, request.params.id, request.ip);
  });

  app.delete<{ Params: { id: string } }>("/api/admin/users/:id", async (request) => {
    const user = await requireUser(request);
    return deleteAccount(user, request.params.id, request.ip);
  });

  app.get("/api/admin/boards", async (request) => {
    const user = await requireUser(request);
    return getBoards(user);
  });

  app.post("/api/admin/boards", async (request, reply) => {
    const user = await requireUser(request);
    const input = boardCreateSchema.parse(request.body);
    const created = await postBoard(user, input, request.ip);
    return reply.status(201).send(created);
  });

  app.patch<{ Params: { id: string } }>("/api/admin/boards/:id", async (request) => {
    const user = await requireUser(request);
    const input = boardPatchSchema.parse(request.body);
    return patchBoard(user, request.params.id, input, request.ip);
  });

  /**
   * 删板块。boardId 是路径参数，权限由 /api/admin/boards 前缀映射到 admin:boards。
   */
  app.delete<{ Params: { id: string } }>("/api/admin/boards/:id", async (request) => {
    const user = await requireUser(request);
    return deleteBoard(user, request.params.id, request.ip);
  });

  /**
   * 板块版主：GET 带回候选成员（带 ?q= 搜索），PUT 整组替换。
   * 与删板块同属 admin:boards —— 指定谁能管这个板块，是板块设置的一部分。
   */
  app.get<{ Params: { id: string }; Querystring: { q?: string } }>(
    "/api/admin/boards/:id/moderators",
    async (request) => {
      const user = await requireUser(request);
      return getBoardModerators(user, request.params.id, request.query.q);
    },
  );

  app.put<{ Params: { id: string } }>("/api/admin/boards/:id/moderators", async (request) => {
    const user = await requireUser(request);
    const input = boardModeratorsSchema.parse(request.body);
    return setBoardModerators(user, request.params.id, input.userIds, request.ip);
  });

  app.get<{ Querystring: { q?: string } }>("/api/admin/tags", async (request) => {
    const user = await requireUser(request);
    return getTags(user, request.query.q);
  });

  app.patch<{ Params: { id: string } }>("/api/admin/tags/:id", async (request) => {
    const user = await requireUser(request);
    const input = tagPatchSchema.parse(request.body);
    return patchTag(user, request.params.id, input, request.ip);
  });

  /**
   * 合并：把 /tags/:id 合并进 body.targetId。
   *
   * 用 POST 而不是 PUT：这不是「把资源设成目标」，而是一次有副作用的操作
   * （删掉一个标签、改写几十条主题的关系）。
   */
  app.post<{ Params: { id: string } }>("/api/admin/tags/:id/merge", async (request) => {
    const user = await requireUser(request);
    const input = tagMergeSchema.parse(request.body);
    return mergeTag(user, request.params.id, input.targetId, request.ip);
  });

  app.get("/api/admin/settings", async (request) => {
    const user = await requireUser(request);
    await assertAdminPrivilege(user, "admin:settings");
    return getSettingsPayload();
  });

  app.put("/api/admin/settings", async (request) => {
    const user = await requireUser(request);
    await assertAdminPrivilege(user, "admin:settings");
    const input = settingsSchema.parse(request.body);
    return updateSettings(user, input.values, request.ip);
  });

  /**
   * 导出站点配置。
   *
   * 响应体不含任何密钥：secrets 里只有「已配置/未配置」的状态。
   * 一份能直接贴进 issue 的配置文件，比一份藏了密文的文件安全得多。
   */
  app.get("/api/admin/settings/export", async (request, reply) => {
    const user = await requireUser(request);
    await assertAdminPrivilege(user, "admin:settings");
    const payload = await exportSettings();
    reply.header(
      "content-disposition",
      'attachment; filename="tiez-settings-' + payload.exportedAt.slice(0, 10) + '.json"',
    );
    return payload;
  });

  app.post("/api/admin/settings/import", async (request) => {
    const user = await requireUser(request);
    await assertAdminPrivilege(user, "admin:settings");
    return importSettings(user, request.body, request.ip);
  });

  app.get<{ Querystring: { q?: string } }>("/api/admin/privileges", async (request) => {
    const user = await requireUser(request);
    return getPrivileges(user, request.query.q);
  });

  app.put<{ Params: { userId: string } }>("/api/admin/privileges/:userId", async (request) => {
    const user = await requireUser(request);
    const input = grantsSchema.parse(request.body);
    return setPrivileges(user, request.params.userId, input.grants, request.ip);
  });

  app.get("/api/admin/invitations", async (request) => {
    const user = await requireUser(request);
    return getInvitations(user);
  });

  app.post("/api/admin/invitations", async (request) => {
    const user = await requireUser(request);
    const input = invitationCreateSchema.parse(request.body);
    return createInvitation(user, input, request.ip);
  });

  app.delete<{ Params: { id: string } }>("/api/admin/invitations/:id", async (request) => {
    const user = await requireUser(request);
    return revokeInvitationCode(user, request.params.id, request.ip);
  });

  /**
   * 审计日志：查看与清理。
   *
   * 这两条路径**不登记**在 privileges.ts 的 privilegeForPath 里，
   * 于是 preHandler 的兜底规则生效：只有 role = admin 能进。
   * 有意为之 —— 谁能删日志，不能由「谁能禁言」推导出来。
   */
  app.get("/api/admin/audit", async (request) => {
    const user = await requireUser(request);
    return getAuditOverview(user);
  });

  app.post("/api/admin/audit/prune", async (request) => {
    const user = await requireUser(request);
    return pruneAudit(user, request.ip);
  });

  app.get<{ Querystring: { q?: string } }>("/api/admin/groups", async (request) => {
    const user = await requireUser(request);
    return getGroups(user, request.query.q);
  });

  app.post("/api/admin/groups", async (request) => {
    const user = await requireUser(request);
    const input = groupCreateSchema.parse(request.body);
    return createGroup(user, input, request.ip);
  });

  app.patch<{ Params: { id: string } }>("/api/admin/groups/:id", async (request) => {
    const user = await requireUser(request);
    const input = groupPatchSchema.parse(request.body);
    return updateGroup(user, request.params.id, input, request.ip);
  });

  app.delete<{ Params: { id: string } }>("/api/admin/groups/:id", async (request) => {
    const user = await requireUser(request);
    return deleteGroup(user, request.params.id, request.ip);
  });

  app.get<{ Params: { id: string } }>("/api/admin/groups/:id/members", async (request) => {
    const user = await requireUser(request);
    return getGroupMembers(user, request.params.id);
  });

  app.put<{ Params: { id: string } }>("/api/admin/groups/:id/members", async (request) => {
    const user = await requireUser(request);
    const input = groupMembersSchema.parse(request.body);
    return setGroupMembers(user, request.params.id, input.userIds, request.ip);
  });

  app.get("/api/admin/titles", async (request) => {
    const user = await requireUser(request);
    return getTitles(user);
  });

  app.post("/api/admin/titles", async (request) => {
    const user = await requireUser(request);
    const input = titleCreateSchema.parse(request.body);
    return createTitle(user, input, request.ip);
  });

  app.patch<{ Params: { id: string } }>("/api/admin/titles/:id", async (request) => {
    const user = await requireUser(request);
    const input = titlePatchSchema.parse(request.body);
    return updateTitle(user, request.params.id, input, request.ip);
  });

  app.delete<{ Params: { id: string } }>("/api/admin/titles/:id", async (request) => {
    const user = await requireUser(request);
    return deleteTitle(user, request.params.id, request.ip);
  });

  /**
   * 信任等级的规则。
   *
   * 条件组在库里是 JSON，这里用 zod 只校验形状，取值范围与重复项的检查
   * 交给 service —— 那些规则需要知道「第几级第几组」，报错才说得清楚。
   */
  const trustConditionSchema = z.object({
    type: z.enum([
      "post_count",
      "thread_count",
      "received_likes",
      "account_age_days",
      "read_thread_count",
      "read_minutes",
      "trust_level",
    ]),
    value: z.number(),
  });
  const trustGroupsSchema = z.array(z.object({ conditions: z.array(trustConditionSchema) }));
  const trustRuleSchema = z.object({
    level: z.number().int().min(1).max(100),
    name: z.string().trim().min(1, "等级名称不能为空").max(24, "等级名称最多 24 个字"),
    groups: trustGroupsSchema,
  });
  const trustPatchSchema = z.object({
    name: z.string().trim().min(1).max(24).optional(),
    groups: trustGroupsSchema.optional(),
  });

  app.get("/api/admin/trust/rules", async (request) => {
    const user = await requireUser(request);
    return listTrustRules(user);
  });

  app.post("/api/admin/trust/rules", async (request, reply) => {
    const user = await requireUser(request);
    const input = trustRuleSchema.parse(request.body);
    const created = await createTrustRule(user, input, request.ip);
    return reply.status(201).send(created);
  });

  app.patch<{ Params: { level: string } }>("/api/admin/trust/rules/:level", async (request) => {
    const user = await requireUser(request);
    const level = Number(request.params.level);
    const input = trustPatchSchema.parse(request.body);
    return updateTrustRule(user, level, input, request.ip);
  });

  app.delete<{ Params: { level: string } }>("/api/admin/trust/rules/:level", async (request) => {
    const user = await requireUser(request);
    return deleteTrustRule(user, Number(request.params.level), request.ip);
  });

  /** 货币：增删改查。停用用 PATCH isActive=false，别删。 */
  app.get("/api/admin/currency/currencies", async (request) => {
    const user = await requireUser(request);
    return listCurrenciesAdmin(user);
  });

  app.post("/api/admin/currency/currencies", async (request, reply) => {
    const user = await requireUser(request);
    const input = currencyWriteSchema.parse(request.body);
    const created = await createCurrency(user, input, request.ip);
    return reply.status(201).send(created);
  });

  app.patch<{ Params: { code: string } }>(
    "/api/admin/currency/currencies/:code",
    async (request) => {
      const user = await requireUser(request);
      const input = currencyPatchSchema.parse(request.body);
      return updateCurrency(user, request.params.code, input, request.ip);
    },
  );

  app.delete<{ Params: { code: string } }>(
    "/api/admin/currency/currencies/:code",
    async (request) => {
      const user = await requireUser(request);
      return deleteCurrency(user, request.params.code, request.ip);
    },
  );

  /** 手动增减。金额带符号：正数发放，负数扣除。 */
  app.post("/api/admin/currency/adjust", async (request) => {
    const user = await requireUser(request);
    const input = adjustSchema.parse(request.body);
    return adjustBalance(user, input, request.ip);
  });

  /** 全站流水。按用户过滤走成员页，这里给的是「最近发生了什么」。 */
  app.get("/api/admin/currency/transactions", async (request) => {
    const user = await requireUser(request);
    const query = adminTxQuerySchema.parse(request.query);
    return listTransactionsAdmin(user, query);
  });

  /** 等级档位：直接编辑门槛与名字，前端不需要重新发版。 */
  app.get("/api/admin/currency/levels", async (request) => {
    const user = await requireUser(request);
    return listTiersAdmin(user);
  });

  app.post("/api/admin/currency/levels", async (request, reply) => {
    const user = await requireUser(request);
    const input = tierSchema.parse(request.body);
    const created = await createTier(user, input, request.ip);
    return reply.status(201).send(created);
  });

  app.patch<{ Params: { id: string } }>("/api/admin/currency/levels/:id", async (request) => {
    const user = await requireUser(request);
    const input = tierPatchSchema.parse(request.body);
    return updateTier(user, request.params.id, input, request.ip);
  });

  app.delete<{ Params: { id: string } }>("/api/admin/currency/levels/:id", async (request) => {
    const user = await requireUser(request);
    return deleteTier(user, request.params.id, request.ip);
  });
}
