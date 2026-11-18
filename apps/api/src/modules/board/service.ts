import { notFound } from "../../lib/errors.ts";
import { findBoardBySlug, listBoardsWithCount, type BoardWithCount } from "./repo.ts";

export async function getBoards(): Promise<BoardWithCount[]> {
  return listBoardsWithCount();
}

export async function getBoardBySlug(slug: string): Promise<BoardWithCount> {
  const board = await findBoardBySlug(slug);
  // 板块不存在与主题不存在用同一个错误：不告诉调用方「这个 slug 曾经存在过」。
  if (!board) throw notFound("板块不存在");
  return board;
}
