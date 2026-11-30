import { randomBytes, randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../db/client.ts";
import { users } from "../db/schema.ts";
import { hashPassword } from "./password.ts";

/** 首次启动建管理员：库里一个 admin 都没有时随机生成强密码并打到控制台 */

/** 用 randomInt 而不是 Math.random：后者不是密码学安全的，输出可预测就等于没有密码 */
const LOWER = "abcdefghijkmnpqrstuvwxyz";
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGIT = "23456789";
const SYMBOL = "!@#$%^&*-_=+";

export function generateStrongPassword(length = 20): string {
  const pools = [LOWER, UPPER, DIGIT, SYMBOL];
  const all = pools.join("");

  // 先保证每类字符各至少一个：生成的密码要贴到别处去用，有些站点会拒绝没有数字的密码
  const chars: string[] = pools.map((pool) => pool[randomInt(pool.length)] as string);
  for (let i = chars.length; i < length; i += 1) {
    chars.push(all[randomInt(all.length)] as string);
  }

  // 打散：不散的话前四位永远是小写大写数字符号，位置可预测。
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j] as string, chars[i] as string];
  }

  return chars.join("");
}

export interface BootstrapResult {
  created: boolean;
  handle?: string;
  password?: string;
}

/** 判断依据是有没有 role = admin 且未删除的账号，不是有没有用户：只要有人注册过就永不建管理员 */
export async function ensureAdminAccount(): Promise<BootstrapResult> {
  const existing = await db
    .select({ id: users.id, handle: users.handle })
    .from(users)
    .where(sql`${users.role} = ${"admin"} and ${users.status} <> ${"deleted"}`)
    .limit(1);

  if (existing.length > 0) return { created: false };

  // handle 用 admin；如果被占用了（比如有人先注册了这个名字），加随机后缀。
  let handle = "admin";
  const taken = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.handle}) = lower(${handle})`)
    .limit(1);
  if (taken.length > 0) {
    handle = `admin_${randomBytes(3).toString("hex")}`;
  }

  const password = generateStrongPassword();
  const passwordHash = await hashPassword(password);

  await db.insert(users).values({
    handle,
    displayName: "管理员",
    passwordHash,
    role: "admin",
    trustLevel: 3,
  });

  return { created: true, handle, password };
}

/** 用 console 而不是 logger：这段输出必须在任何日志配置下都能看见，且是给终端前的人看的 */
export function printBootstrapResult(result: BootstrapResult): void {
  if (!result.created) return;

  const line = "=".repeat(64);
  console.log("");
  console.log(line);
  console.log("  已创建初始管理员账户");
  console.log(line);
  console.log(`  用户名：${result.handle}`);
  console.log(`  密码：  ${result.password}`);
  console.log("");
  console.log("  这串密码只显示这一次，请立刻保存到密码管理器。");
  console.log("  登录后请在「设置」里修改它。");
  console.log(line);
  console.log("");
}