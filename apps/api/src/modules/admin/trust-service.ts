import { eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { trustRules, users } from "../../db/schema.ts";
import { conflict, notFound, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { writeAudit } from "../moderation/repo.ts";
import {
  loadTrustRules,
  parseGroups,
  TRUST_CONDITION_LABELS,
  type TrustCondition,
  type TrustConditionType,
  type TrustRule,
} from "../user/trust.ts";
import { assertAdminPrivilege } from "./privileges.ts";

/**
 * 信任等级规则的后台管理。
 *
 * 权限用 admin:users：等级决定「能做什么」，和头衔、成员管理是同一类事。
 *
 * 这里不做「保存前试算每个人会掉到几级」——等级只升不降，
 * 调高门槛不会影响已经到过的人，所以试算除了吓人没有实际用途。
 */

const MAX_LEVEL = 100;
const MAX_GROUPS = 8;
const MAX_CONDITIONS = 12;

/** 各条件类型的取值口径：给后台表单和错误提示共用。 */
export interface ConditionMeta {
  type: TrustConditionType;
  label: string;
  /** 单位，前端拼在输入框后面。 */
  unit: string;
  min: number;
  max: number;
}

export const TRUST_CONDITION_META: readonly ConditionMeta[] = [
  { type: "post_count", label: TRUST_CONDITION_LABELS.post_count, unit: "帖", min: 1, max: 100000 },
  { type: "thread_count", label: TRUST_CONDITION_LABELS.thread_count, unit: "个", min: 1, max: 100000 },
  { type: "received_likes", label: TRUST_CONDITION_LABELS.received_likes, unit: "次", min: 1, max: 100000 },
  { type: "account_age_days", label: TRUST_CONDITION_LABELS.account_age_days, unit: "天", min: 0, max: 3650 },
  { type: "read_thread_count", label: TRUST_CONDITION_LABELS.read_thread_count, unit: "个", min: 1, max: 100000 },
  { type: "read_minutes", label: TRUST_CONDITION_LABELS.read_minutes, unit: "分钟", min: 1, max: 100000 },
  { type: "trust_level", label: TRUST_CONDITION_LABELS.trust_level, unit: "级", min: 1, max: MAX_LEVEL },
];

function metaOf(type: TrustConditionType): ConditionMeta {
  return TRUST_CONDITION_META.find((item) => item.type === type) ?? TRUST_CONDITION_META[0]!;
}

/**
 * 校验并规整一份规则。
 *
 * 拒绝空组而不是把它当成「永远成立」：空组永远成立的话，
 * 后台删掉最后一条条件就会让这个等级对全站开放 —— 一个手滑改掉全站权限。
 */
function normalizeGroups(level: number, groups: TrustRule["groups"]): TrustRule["groups"] {
  if (groups.length === 0) throw validationFailed(`第 ${level} 级至少要有一个条件组`);
  if (groups.length > MAX_GROUPS) throw validationFailed(`第 ${level} 级最多 ${MAX_GROUPS} 个条件组`);

  return groups.map((group, groupIndex) => {
    const where = `第 ${level} 级第 ${groupIndex + 1} 组`;
    if (group.conditions.length === 0) throw validationFailed(`${where}至少要有一个条件`);
    if (group.conditions.length > MAX_CONDITIONS) {
      throw validationFailed(`${where}最多 ${MAX_CONDITIONS} 个条件`);
    }

    const seen = new Set<string>();
    const conditions: TrustCondition[] = group.conditions.map((condition) => {
      const meta = metaOf(condition.type);
      if (seen.has(condition.type)) throw validationFailed(`${where}里「${meta.label}」重复了`);
      seen.add(condition.type);
      if (!Number.isFinite(condition.value) || !Number.isInteger(condition.value)) {
        throw validationFailed(`${where}的「${meta.label}」要填整数`);
      }
      if (condition.value < meta.min || condition.value > meta.max) {
        throw validationFailed(`${where}的「${meta.label}」要在 ${meta.min} 到 ${meta.max} 之间`);
      }
      return { type: condition.type, value: condition.value };
    });

    return { conditions };
  });
}

export interface TrustAdminPayload {
  /** 所有条件类型与其取值范围，前端据此渲染下拉框与单位。 */
  conditionTypes: readonly ConditionMeta[];
  rules: Array<{
    level: number;
    name: string;
    groups: TrustRule["groups"];
    /** 有多少人已经到达这一级，改门槛前先看影响面。 */
    reached: number;
  }>;
}

export async function listTrustRules(actor: SessionUser): Promise<TrustAdminPayload> {
  await assertAdminPrivilege(actor, "admin:users");
  const rules = await loadTrustRules();

  // 到达人数看 users.trust_level：它是单调写回的结果，正好等于「已经到过」。
  // 逐个等级去套规则现算会得出「现在够格的人」，那和实际展示的等级不一致。
  const counts = await db
    .select({ level: users.trustLevel, total: sql<number>`count(*)::int` })
    .from(users)
    .where(sql`${users.status} = ${"active"}`)
    .groupBy(users.trustLevel);

  return {
    conditionTypes: TRUST_CONDITION_META,
    rules: rules.map((rule) => {
      let reached = 0;
      for (const row of counts) if (Number(row.level) >= rule.level) reached += Number(row.total);
      return { level: rule.level, name: rule.name, groups: rule.groups, reached };
    }),
  };
}

/**
 * 审计里的 target_id 占位。
 *
 * audit_logs.target_id 是 uuid 类型，而信任等级的主键是整数序号，
 * 直接塞 "3" 会让 writeAudit 抛 invalid input syntax for type uuid。
 * 所以 target_id 用一个固定的 kind 值，等级本身记在 before/after 的 JSON 里。
 */
export const TRUST_RULE_AUDIT_TARGET = "00000000-0000-4000-8000-000000000000";

export interface TrustRuleWriteInput {
  level: number;
  name: string;
  groups: TrustRule["groups"];
}

/** 新增一个等级。等级序号必须没被占用，插入到中间也不会重排别人的等级。 */
export async function createTrustRule(
  actor: SessionUser,
  input: TrustRuleWriteInput,
  ip: string | null,
): Promise<TrustRuleWriteInput> {
  await assertAdminPrivilege(actor, "admin:users");
  assertLevel(input.level);
  const name = input.name.trim();
  if (name.length === 0) throw validationFailed("等级名称不能为空");
  const groups = normalizeGroups(input.level, input.groups);

  const existing = await db.select().from(trustRules).where(eq(trustRules.level, input.level)).limit(1);
  if (existing.length > 0) throw conflict(`第 ${input.level} 级已经存在了`);

  await db.insert(trustRules).values({ level: input.level, name, groups });
  await writeAudit({
    actorId: actor.id,
    action: "trust_rule.create",
    // 审计表的 target_id 是 uuid 列，等级序号（整数）塞不进去 —— 用固定的 kind 值，
    // 具体等级写在 before/after 的 JSON 里（查审计时看 after->>'level'）。
    targetType: "trust_rule",
    targetId: TRUST_RULE_AUDIT_TARGET,
    before: null,
    after: { level: input.level, name, groups },
    ip,
  });
  return { level: input.level, name, groups };
}

/** 改一个等级。等级序号不可改：它同时是别人条件里的引用目标。 */
export async function updateTrustRule(
  actor: SessionUser,
  level: number,
  input: { name?: string; groups?: TrustRule["groups"] },
  ip: string | null,
): Promise<TrustRuleWriteInput> {
  await assertAdminPrivilege(actor, "admin:users");
  const rows = await db.select().from(trustRules).where(eq(trustRules.level, level)).limit(1);
  const before = rows[0];
  if (!before) throw notFound("这个信任等级不存在");

  const name = input.name === undefined ? before.name : input.name.trim();
  if (name.length === 0) throw validationFailed("等级名称不能为空");
  const groups = input.groups === undefined ? parseGroups(before.groups) : normalizeGroups(level, input.groups);

  await db
    .update(trustRules)
    .set({ name, groups, updatedAt: new Date() })
    .where(eq(trustRules.level, level));

  await writeAudit({
    actorId: actor.id,
    action: "trust_rule.update",
    targetType: "trust_rule",
    targetId: TRUST_RULE_AUDIT_TARGET,
    before: { name: before.name, groups: parseGroups(before.groups) },
    after: { name, groups },
    ip,
  });
  return { level, name, groups };
}

/**
 * 删一个等级。
 *
 * 允许删：门槛没了就是「这一级不再作为目标」，已经有这个等级的人保持原样（只升不降），
 * 别的等级条件里如果引用了它，会变成永远不成立 —— 那种配置要管理员自己改回来。
 * 但至少要留一个等级，否则全站只剩 0 级，规则引擎失去意义。
 */
export async function deleteTrustRule(actor: SessionUser, level: number, ip: string | null): Promise<{ level: number }> {
  await assertAdminPrivilege(actor, "admin:users");
  const rows = await db.select().from(trustRules).where(eq(trustRules.level, level)).limit(1);
  const before = rows[0];
  if (!before) throw notFound("这个信任等级不存在");

  const all = await db.select({ level: trustRules.level }).from(trustRules);
  if (all.length <= 1) throw conflict("至少要保留一个信任等级");

  await db.delete(trustRules).where(eq(trustRules.level, level));
  await writeAudit({
    actorId: actor.id,
    action: "trust_rule.delete",
    targetType: "trust_rule",
    targetId: TRUST_RULE_AUDIT_TARGET,
    before: { name: before.name, groups: parseGroups(before.groups) },
    after: null,
    ip,
  });
  return { level };
}

function assertLevel(level: number): void {
  if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) {
    throw validationFailed(`等级序号要在 1 到 ${MAX_LEVEL} 之间`);
  }
}
