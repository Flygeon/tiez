/** drizzle 把驱动错误包了一层，真正的 pg 错误码在 error.cause 上甚至更深，必须顺着 cause 链找 */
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
