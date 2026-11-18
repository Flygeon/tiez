import { isUniqueViolation } from "../../lib/db-errors.ts";
import { conflict, notFound } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { writeAudit } from "../moderation/repo.ts";
import { invalidateTitleCache } from "../user/titles.ts";
import {
  deleteTitle as deleteTitleRow,
  insertTitle,
  listAllTitles,
  updateTitle as updateTitleRow,
  type TitleRowData,
  type TitleWriteInput,
} from "./titles-repo.ts";
import { assertAdminPrivilege } from "./privileges.ts";

/**
 * 头衔的后台管理。
 *
 * 头衔是自动解锁的标签，不是权限：门槛只是数字，满足就显示。
 * 所以这里只有增删改，没有「授予某人某头衔」——那样它就成了半个权限系统。
 */
export async function getTitles(actor: SessionUser): Promise<{ titles: TitleRowData[] }> {
  await assertAdminPrivilege(actor, "admin:users");
  return { titles: await listAllTitles() };
}

function normalizeDescription(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function createTitle(actor: SessionUser, input: TitleWriteInput, ip: string | null): Promise<TitleRowData> {
  await assertAdminPrivilege(actor, "admin:users");

  let created: TitleRowData;
  try {
    created = await insertTitle({ ...input, description: normalizeDescription(input.description) });
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict("这个头衔标识已经被占用了");
    throw error;
  }

  invalidateTitleCache();
  await writeAudit({
    actorId: actor.id,
    action: "title.create",
    targetType: "title",
    targetId: created.id,
    before: null,
    after: { slug: created.slug, name: created.name, minPosts: created.minPosts, minLikes: created.minLikes, minDays: created.minDays },
    ip,
  });
  return created;
}

export async function updateTitle(
  actor: SessionUser,
  titleId: string,
  input: Partial<TitleWriteInput>,
  ip: string | null,
): Promise<TitleRowData> {
  await assertAdminPrivilege(actor, "admin:users");

  const before = (await listAllTitles()).find((row) => row.id === titleId);
  if (!before) throw notFound("头衔不存在");

  const patch: Partial<TitleWriteInput> = { ...input };
  if (input.description !== undefined) patch.description = normalizeDescription(input.description);

  let updated: TitleRowData | null;
  try {
    updated = await updateTitleRow(titleId, patch);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict("这个头衔标识已经被占用了");
    throw error;
  }
  if (!updated) throw notFound("头衔不存在");

  invalidateTitleCache();
  await writeAudit({
    actorId: actor.id,
    action: "title.update",
    targetType: "title",
    targetId: titleId,
    before: { slug: before.slug, name: before.name, minPosts: before.minPosts, minLikes: before.minLikes, minDays: before.minDays, priority: before.priority, isActive: before.isActive },
    after: { slug: updated.slug, name: updated.name, minPosts: updated.minPosts, minLikes: updated.minLikes, minDays: updated.minDays, priority: updated.priority, isActive: updated.isActive },
    ip,
  });
  return updated;
}

export async function deleteTitle(actor: SessionUser, titleId: string, ip: string | null): Promise<{ id: string }> {
  await assertAdminPrivilege(actor, "admin:users");

  const before = (await listAllTitles()).find((row) => row.id === titleId);
  if (!before) throw notFound("头衔不存在");

  await deleteTitleRow(titleId);
  invalidateTitleCache();
  await writeAudit({
    actorId: actor.id,
    action: "title.delete",
    targetType: "title",
    targetId: titleId,
    before: { slug: before.slug, name: before.name },
    after: null,
    ip,
  });
  return { id: titleId };
}