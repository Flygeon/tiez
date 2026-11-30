import { forbidden } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { isBoardModerator } from "../board/repo.ts";
import { hasGrant } from "../admin/privileges-repo.ts";

/** 能否管该板块：admin 与 role=moderator 全站放行，其余查 board_moderators。 */
export async function canModerateBoard(user: SessionUser, boardId: string): Promise<boolean> {
  // 勾了「站内维护」的人就是一个不绑板块的维护者，角色不再单独放行。
  if (await hasGrant(user.id, "moderate")) return true;
  return isBoardModerator(user.id, boardId);
}

export async function assertCanModerateBoard(
  user: SessionUser,
  boardId: string,
  message = "需要维护者权限",
): Promise<void> {
  if (!(await canModerateBoard(user, boardId))) throw forbidden(message);
}
