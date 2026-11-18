import { hash, verify } from "@node-rs/argon2";

/**
 * 密码哈希。
 *
 * 用 argon2id（@node-rs/argon2 的默认算法）：它是目前密码哈希的推荐选择，
 * 内存硬，抗 GPU/ASIC 暴力破解，远超 bcrypt 的 72 字节截断限制——
 * 中文密码按 UTF-8 一个字符三字节，bcrypt 到第 24 个汉字就被截断了。
 *
 * 参数用库的默认值（m=19456 KiB, t=2, p=1），这是 OWASP 2024 推荐的档位。
 * 不要为了「更快」调低内存：那正是攻击者想要的方向。
 */

const OPTIONS = {
  // OWASP 密码存储备忘单的推荐下限：19 MiB / 2 次迭代 / 1 并行度。
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, OPTIONS);
}

/**
 * 校验密码。
 *
 * 任何异常都返回 false 而不是抛出：哈希串损坏、算法不匹配、参数越界——
 * 对调用方来说都是「这个密码不对」，把它变成 500 只会泄漏服务端内部状态。
 * 时间侧信道由 argon2 自身的常量时间比较覆盖，这里不需要额外填充。
 */
export async function verifyPassword(hashed: string, plain: string): Promise<boolean> {
  try {
    return await verify(hashed, plain);
  } catch {
    return false;
  }
}
