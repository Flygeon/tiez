import { eq, inArray } from "drizzle-orm";
import { sendNotification, type PushSubscription } from "web-push";
import { db } from "../../db/client.ts";
import { pushSubscriptions } from "../../db/schema.ts";
import { env } from "../../env.ts";

/** 浏览器推送：VAPID 两把钥匙都配了才启用；推送是尽力而为，失败不影响站内通知 */

export function pushEnabled(): boolean {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

export function pushPublicKey(): string | null {
  return pushEnabled() ? (env.VAPID_PUBLIC_KEY ?? null) : null;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
}

export async function savePushSubscription(
  userId: string,
  input: { endpoint: string; p256dh: string; auth: string },
): Promise<void> {
  // 同一台设备换了账号登录：endpoint 唯一，归属跟着最新登录的人走
  await db
    .insert(pushSubscriptions)
    .values({ userId, ...input })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId, p256dh: input.p256dh, auth: input.auth },
    });
}

export async function removePushSubscription(userId: string, endpoint: string): Promise<void> {
  const rows = await db
    .select({ id: pushSubscriptions.id, userId: pushSubscriptions.userId })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, endpoint))
    .limit(1);
  const row = rows[0];
  if (row && row.userId === userId) {
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, row.id));
  }
}

export async function sendPushToUsers(userIds: string[], payload: PushPayload): Promise<void> {
  if (!pushEnabled() || userIds.length === 0) return;
  const subs = await db
    .select()
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.userId, [...new Set(userIds)]));
  const body = JSON.stringify(payload);
  await Promise.all(
    subs.map(async (sub) => {
      const target: PushSubscription = {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      };
      try {
        await sendNotification(target, body, {
          TTL: 3600,
          vapidDetails: {
            subject: env.VAPID_SUBJECT,
            publicKey: env.VAPID_PUBLIC_KEY ?? "",
            privateKey: env.VAPID_PRIVATE_KEY ?? "",
          },
        });
      } catch (err) {
        // 404/410 = 浏览器已注销这条订阅，删掉免得每次白发
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
        }
      }
    }),
  );
}
