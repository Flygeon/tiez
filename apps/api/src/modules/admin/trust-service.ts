import { eq, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { trustRules, users } from "../../db/schema.ts";
import { conflict, notFound, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { writeAudit } from "../moderation/repo.ts";
import {
  loadTrustRules,
  parseGroups,
  parseLimits,
  TRUST_CONDITION_LABELS,
  type TrustCondition,
  type TrustConditionType,
  type TrustLevelLimits,
  type TrustRule,
} from "../user/trust.ts";
import { assertAdminPrivilege } from "./privileges.ts";

/** 信任等级规则的后台管理，权限用 admin:users；等级只升不降，保存前不做掉级试算。 */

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

/** 校验并规整规则：空组一律拒绝，空组若当永远成立会让整个等级对全站开放。 */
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
    description: string;
    minPoints: number;
    limits: TrustLevelLimits;
    groups: TrustRule["groups"];
    /** 有多少人已经到达这一级，改门槛前先看影响面。 */
    reached: number;
  }>;
}

export async function listTrustRules(actor: SessionUser): Promise<TrustAdminPayload> {
  await assertAdminPrivilege(actor, "admin:users");
  const rules = await loadTrustRules();

  // 到达人数看 users.trust_level：它是单调写回的结果，正好等于「已经到过」。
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
      return {
        level: rule.level,
        name: rule.name,
        description: rule.description,
        minPoints: rule.minPoints,
        limits: rule.limits,
        groups: rule.groups,
        reached,
      };
    }),
  };
}

/** audit_logs.target_id 是 uuid 而等级是整数，故用固定占位，等级记在 before/after 的 JSON 里。 */
export const TRUST_RULE_AUDIT_TARGET = "00000000-0000-4000-8000-000000000000";

export interface TrustRuleWriteInput {
  level: number;
  name: string;
  description?: string;
  minPoints?: number;
  limits?: Partial<TrustLevelLimits>;
  groups?: TrustRule["groups"];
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
  const groups = input.groups && input.groups.length > 0 ? normalizeGroups(input.level, input.groups) : [];
  const minPoints = Math.max(0, Math.floor(input.minPoints ?? 0));
  const description = (input.description ?? "").trim();
  const limits = parseLimits(input.limits, input.level);

  const existing = await db.select().from(trustRules).where(eq(trustRules.level, input.level)).limit(1);
  if (existing.length > 0) throw conflict(`第 ${input.level} 级已经存在了`);

  await db.insert(trustRules).values({ level: input.level, name, description, minPoints, limits, groups });
  await writeAudit({
    actorId: actor.id,
    action: "trust_rule.create",
    targetType: "trust_rule",
    targetId: TRUST_RULE_AUDIT_TARGET,
    before: null,
    after: { level: input.level, name, description, minPoints, limits },
    ip,
  });
  return { level: input.level, name, description, minPoints, limits, groups };
}

/** 改一个等级。等级序号不可改：它同时是别人条件里的引用目标。 */
export async function updateTrustRule(
  actor: SessionUser,
  level: number,
  input: {
    name?: string;
    description?: string;
    minPoints?: number;
    limits?: Partial<TrustLevelLimits>;
    groups?: TrustRule["groups"];
  },
  ip: string | null,
): Promise<TrustRuleWriteInput> {
  await assertAdminPrivilege(actor, "admin:users");
  const rows = await db.select().from(trustRules).where(eq(trustRules.level, level)).limit(1);
  const before = rows[0];
  if (!before) throw notFound("这个信任等级不存在");

  const name = input.name === undefined ? before.name : input.name.trim();
  if (name.length === 0) throw validationFailed("等级名称不能为空");
  const description = input.description === undefined ? before.description : input.description.trim();
  const minPoints =
    input.minPoints === undefined ? before.minPoints : Math.max(0, Math.floor(input.minPoints));
  const limits =
    input.limits === undefined
      ? parseLimits(before.limits, level)
      : parseLimits({ ...(typeof before.limits === "object" && before.limits ? before.limits : {}), ...input.limits }, level);
  const groups =
    input.groups === undefined
      ? parseGroups(before.groups)
      : input.groups.length > 0
        ? normalizeGroups(level, input.groups)
        : [];

  await db
    .update(trustRules)
    .set({ name, description, minPoints, limits, groups, updatedAt: new Date() })
    .where(eq(trustRules.level, level));

  await writeAudit({
    actorId: actor.id,
    action: "trust_rule.update",
    targetType: "trust_rule",
    targetId: TRUST_RULE_AUDIT_TARGET,
    before: { name: before.name, minPoints: before.minPoints },
    after: { name, minPoints, limits },
    ip,
  });
  return { level, name, description, minPoints, limits, groups };
}

/** 删等级允许已有该等级的人保持原样，但至少要留一个等级。 */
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
