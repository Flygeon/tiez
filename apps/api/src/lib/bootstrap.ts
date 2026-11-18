import { randomBytes, randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../db/client.ts";
import { users } from "../db/schema.ts";
import { hashPassword } from "./password.ts";

/**
 * 首次启动时创建管理员账户。
 *
 * 开源项目最容易出问题的一步是「第一次怎么进去」：
 * 多数方案要么写一个 admin/admin 的默认账户（部署当天就被扫到），
 * 要么要求你先跑某个脚本、自己设一个密码（多一步就有人跳过）。
 *
 * 这里的做法是：**库里一个管理员都没有时**，随机生成一个强密码，
 * 建号，把密码打到控制台。密码不出现在任何文件里，也不需要环境变量。
 */

/**
 * 生成密码。
 *
 * 用 randomInt 而不是 Math.random：后者不是密码学安全的，
 * 它的输出可以被预测 —— 一个可预测的管理员密码等于没有密码。
 *
 * 字符集刻意去掉容易混淆的 0/O、1/l/I：这个密码要被人从控制台
 * 抄到登录框里，抄错一次就得重新部署。
 */
const LOWER = "abcdefghijkmnpqrstuvwxyz";
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGIT = "23456789";
const SYMBOL = "!@#$%^&*-_=+";

export function generateStrongPassword(length = 20): string {
  const pools = [LOWER, UPPER, DIGIT, SYMBOL];
  const all = pools.join("");

  // 先保证每类字符各至少一个：某些站点的密码策略会拒绝「没有数字」的密码，
  // 而这里生成的密码是要贴到别处去用的。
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

/**
 * 确保至少有一个可用的管理员。
 *
 * 判断依据是「有没有 role = admin 且未被删除的账号」，不是「有没有用户」。
 * 用后者的话，只要有人注册过就永远不会创建管理员 —— 而这个站
 * 可能一个能进后台的人都没有。
 */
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
    email: `${handle}@localhost.invalid`,
    passwordHash,
    role: "admin",
    trustLevel: 3,
  });

  return { created: true, handle, password };
}

/**
 * 把初始化结果打到控制台。
 *
 * 用 console 而不是 logger：这段输出必须在任何日志配置下都能看见，
 * 而且是给「站在终端前的人」看的，不是给日志采集器看的。
 */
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