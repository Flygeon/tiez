import { forbidden } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { isBoardModerator } from "../board/repo.ts";
import { hasGrant } from "../admin/privileges-repo.ts";

/**
 * 「这个人能不能管这个板块」。
 *
 * 三层：admin 与 role = moderator 是全站的（沿用改造前的语义，别人的维护者身份
 * 不会因为这次改动失效）；其余人看 board_moderators 里有没有自己那一行。
 *
 * 判定只看板块，不看主题/楼层本身——调用方负责先把 boardId 查出来。
 */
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
