/**
 * 数据库错误的判定。
 *
 * 为什么单独放在这里：drizzle 把驱动抛出的错误包了一层（DrizzleQueryError），
 * 真正的 pg 错误码在 error.cause 上，甚至再深一层。各处自己写
 * `error.code === "23505"` 会漏掉外层包装，于是「重名」变成 500 而不是 409 ——
 * 用户看到的是「服务器出错了」，也没人知道该改哪个字段。
 */
function collectCauses(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = error;
  // 最多走 4 层：够穿透 drizzle / pg 的包装，也避免环形 cause 把这里转死。
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof current !== "object" || current === null) break;
    chain.push(current);
    current = (current as { cause?: unknown }).cause;
  }
  return chain;
}

/** 唯一键冲突（23505）。 */
export function isUniqueViolation(error: unknown): boolean {
  return collectCauses(error).some(
    (item) => (item as { code?: string }).code === "23505",
  );
}
