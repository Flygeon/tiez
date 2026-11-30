import { hash, verify } from "@node-rs/argon2";

/** 用 argon2id：内存硬，抗 GPU/ASIC 暴力破解，且没有 bcrypt 的 72 字节截断（中文到第 24 个汉字就断） */

const OPTIONS = {
  // OWASP 密码存储备忘单的推荐下限：19 MiB / 2 次迭代 / 1 并行度。
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, OPTIONS);
}

/** 任何异常都返回 false：把损坏的哈希串变成 500 只会泄漏服务端内部状态 */
export async function verifyPassword(hashed: string, plain: string): Promise<boolean> {
  try {
    return await verify(hashed, plain);
  } catch {
    return false;
  }
}
