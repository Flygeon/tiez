import { randomInt } from "node:crypto";
import { validationFailed } from "../../lib/errors.ts";
import {
  consumeInvitation,
  recordRedemption,
  releaseInvitation,
} from "./repo.ts";

/**
 * 邀请码的生成与核销。
 *
 * 字母表去掉了 I / O / 0 / 1：这几对在握手写、口头念的时候必然出错，
 * 而邀请码正是靠人传给人的东西 —— 一张要念三遍才对的码等于没有。
 */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 16;

export function generateInvitationCode(): string {
  let code = "";
  for (let index = 0; index < CODE_LENGTH; index += 1) {
    // charAt 而不是 ALPHABET[i]：下标访问在 noUncheckedIndexedAccess 下是 string | undefined。
    code += ALPHABET.charAt(randomInt(ALPHABET.length));
  }
  return code;
}

/**
 * 归一化用户输入的邀请码：去掉空格与连字符、转大写。
 *
 * 码在库里只存一种形态（大写、无分隔）。展示时补连字符只是排版，
 * 所以复制粘贴回来时带不带分隔符都该能用 —— 否则「明明一样却提示无效」。
 */
export function normalizeInvitationCode(raw: string): string {
  return raw.replace(/[\s-]/g, "").toUpperCase();
}

export interface ConsumedInvitation {
  codeId: string;
  code: string;
}

/**
 * 核销一张邀请码。不可用时抛 422，字段指向 inviteCode ——
 * 注册表单要能把错误显示在那一格上，而不是弹一条不知道哪错了的提示。
 */
export async function consumeInvitationCode(raw: string): Promise<ConsumedInvitation> {
  const normalized = normalizeInvitationCode(raw);
  if (normalized.length === 0) {
    throw validationFailed("请填写邀请码", [{ field: "inviteCode", message: "请填写邀请码" }]);
  }

  const codeId = await consumeInvitation(normalized);
  if (!codeId) {
    throw validationFailed("邀请码无效或已用完", [
      { field: "inviteCode", message: "邀请码无效或已用完" },
    ]);
  }

  return { codeId, code: normalized };
}

/** 建号成功后记一笔来源。失败不阻断注册：账记不上，人已经进来了。 */
export async function recordInvitationUse(codeId: string, userId: string): Promise<void> {
  await recordRedemption(codeId, userId);
}

/** 建号失败时退回名额。 */
export async function releaseInvitationUse(codeId: string): Promise<void> {
  await releaseInvitation(codeId);
}
