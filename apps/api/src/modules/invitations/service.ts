import { randomInt } from "node:crypto";
import { validationFailed } from "../../lib/errors.ts";
import {
  consumeInvitation,
  recordRedemption,
  releaseInvitation,
} from "./repo.ts";

/** 邀请码生成与核销；字母表去掉 I/O/0/1，因其靠人口头传递。 */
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

/** 归一化输入码：去空格与连字符、转大写，库内只存这一种形态。 */
export function normalizeInvitationCode(raw: string): string {
  return raw.replace(/[\s-]/g, "").toUpperCase();
}

export interface ConsumedInvitation {
  codeId: string;
  code: string;
}

/** 核销邀请码，不可用时 422 且字段指向 inviteCode 以便表单就地显示。 */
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
