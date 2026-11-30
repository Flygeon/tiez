import { desc, eq } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { posts } from "../../db/schema.ts";
import { forbidden, validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { getSettings } from "../settings/service.ts";

/** 反灌水：敏感词直接拒、新成员频率与重复内容拦截、新成员待审词自动隐藏 */

function firstHit(text: string, words: string[]): string | null {
  const lowered = text.toLowerCase();
  return words.find((word) => lowered.includes(word)) ?? null;
}

export async function assertNoBlockedWords(...parts: string[]): Promise<void> {
  const settings = await getSettings();
  if (settings.blockedWords.length === 0) return;
  if (firstHit(parts.join("\n"), settings.blockedWords)) {
    throw validationFailed("内容包含不允许发布的词语");
  }
}

/** 回复前：新成员频率限制 + 同人短时间内重复正文 */
export async function assertReplyAllowed(user: SessionUser, bodyText: string): Promise<void> {
  const settings = await getSettings();
  const [latest] = await db
    .select({ createdAt: posts.createdAt, bodyText: posts.bodyText })
    .from(posts)
    .where(eq(posts.authorId, user.id))
    .orderBy(desc(posts.createdAt))
    .limit(1);
  if (!latest) return;

  const elapsedSec = (Date.now() - latest.createdAt.getTime()) / 1000;
  if (user.trustLevel === 0 && settings.newUserReplyIntervalSeconds > 0) {
    const wait = Math.ceil(settings.newUserReplyIntervalSeconds - elapsedSec);
    if (wait > 0) throw forbidden(`新成员两次回复需间隔 ${settings.newUserReplyIntervalSeconds} 秒，请 ${wait} 秒后再试`);
  }
  if (
    settings.duplicateWindowMinutes > 0 &&
    elapsedSec < settings.duplicateWindowMinutes * 60 &&
    latest.bodyText.trim() === bodyText.trim()
  ) {
    throw validationFailed("和你上一条内容完全相同");
  }
}

/** 新成员命中待审词时返回命中的词，调用方据此隐藏楼层并进举报队列 */
export async function reviewHit(user: SessionUser, bodyText: string): Promise<string | null> {
  if (user.trustLevel > 0) return null;
  const settings = await getSettings();
  if (settings.newUserReviewWords.length === 0) return null;
  return firstHit(bodyText, settings.newUserReviewWords);
}
