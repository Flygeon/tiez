import { Cron } from "croner";
import { desc, eq, lt, sql } from "drizzle-orm";
import { db } from "../db/client.ts";
import {
  auditLogs,
  authTokens,
  emailChanges,
  files,
  posts,
  sessions,
  siteSettings,
  users,
  webauthnChallenges,
} from "../db/schema.ts";
import { removeObject } from "../modules/files/storage.ts";
import { getSettings } from "../modules/settings/service.ts";

export interface CleanupJob {
  stop(): void;
  nextRun: Date | null;
}

export async function runCleanupOnce(): Promise<{
  sessions: number;
  tokens: number;
  emailChanges: number;
  challenges: number;
  auditLogs: number;
  orphanFiles: number;
}> {
  const now = new Date();
  const [sRows, tRows, eRows, wRows] = await Promise.all([
    db.delete(sessions).where(lt(sessions.expiresAt, now)).returning({ id: sessions.id }),
    db.delete(authTokens).where(lt(authTokens.expiresAt, now)).returning({ id: authTokens.id }),
    db.delete(emailChanges).where(lt(emailChanges.expiresAt, now)).returning({ id: emailChanges.id }),
    db
      .delete(webauthnChallenges)
      .where(lt(webauthnChallenges.expiresAt, now))
      .returning({ id: webauthnChallenges.id }),
  ]);

  const settings = await getSettings();
  let deletedAudit = 0;
  if (settings.auditRetentionDays > 0) {
    const cutoff = new Date(now.getTime() - settings.auditRetentionDays * 86_400_000);
    const aRows = await db
      .delete(auditLogs)
      .where(lt(auditLogs.createdAt, cutoff))
      .returning({ id: auditLogs.id });
    deletedAudit = aRows.length;
  }

  // 孤儿上传文件：超过 24 小时且未被帖子或用户头像引用
  const fileCutoff = new Date(now.getTime() - 24 * 3_600_000);
  const candidates = await db
    .select({ id: files.id, key: files.key })
    .from(files)
    .where(lt(files.createdAt, fileCutoff))
    .orderBy(desc(files.createdAt))
    .limit(200);

  let orphanFiles = 0;
  for (const item of candidates) {
    const needle = `/uploads/${item.key}`;
    const [inPost, inAvatar, inSetting] = await Promise.all([
      db
        .select({ id: posts.id })
        .from(posts)
        .where(sql`position(${needle} in ${posts.bodyMd}) > 0`)
        .limit(1),
      db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.avatarUrl, needle))
        .limit(1),
      db
        .select({ key: siteSettings.key })
        .from(siteSettings)
        .where(sql`position(${needle} in ${siteSettings.value}::text) > 0`)
        .limit(1),
    ]);
    if (inPost.length > 0 || inAvatar.length > 0 || inSetting.length > 0) continue;

    await removeObject(item.key).catch(() => {});
    await db.delete(files).where(eq(files.id, item.id));
    orphanFiles += 1;
  }

  return {
    sessions: sRows.length,
    tokens: tRows.length,
    emailChanges: eRows.length,
    challenges: wRows.length,
    auditLogs: deletedAudit,
    orphanFiles,
  };
}

/** 每天凌晨 3 点执行一次清理，protect 防止重入。 */
export function startCleanupJob(): CleanupJob {
  const job = new Cron("0 3 * * *", { protect: true, catch: true }, async () => {
    await runCleanupOnce();
  });
  return {
    stop: () => job.stop(),
    nextRun: job.nextRun(),
  };
}
