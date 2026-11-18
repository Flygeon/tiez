import { validationFailed } from "./errors.ts";

/**
 * 游标分页。
 *
 * 为什么不用 offset：offset 在数据变动时会漏行或重复行——用户翻到第 3 页时
 * 有人发了新帖，第 2 页末尾那条就会被挤到第 3 页开头，翻页的人看到重复内容。
 * 游标编码的是"从哪一条之后继续"，插入新数据不影响已翻过的位置。
 *
 * 游标内容对客户端是不透明的，但服务端必须能校验它：
 * 一个手写的、格式错乱的 cursor 应该得到 422，而不是静默返回第一页。
 */
export interface CursorPayload {
  /** 排序键。时间戳用 ISO 字符串，保证 JSON 往返不丢精度。 */
  key: string;
  /** 决胜键，通常是 uuid。同一毫秒内的多条记录靠它定序。 */
  id: string;
}

const CURSOR_VERSION = 1;

export function encodeCursor(payload: CursorPayload): string {
  const raw = JSON.stringify({ v: CURSOR_VERSION, k: payload.key, i: payload.id });
  return Buffer.from(raw, "utf8").toString("base64url");
}

export function decodeCursor(cursor: string): CursorPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw validationFailed("游标格式不正确");
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("v" in parsed) ||
    !("k" in parsed) ||
    !("i" in parsed) ||
    typeof parsed.k !== "string" ||
    typeof parsed.i !== "string"
  ) {
    throw validationFailed("游标格式不正确");
  }

  const version = (parsed as { v: unknown }).v;
  if (version !== CURSOR_VERSION) {
    // 版本不同意味着排序方式变了，旧游标不能继续用，否则会从错误的位置开始。
    throw validationFailed("游标已过期，请从第一页重新开始");
  }

  return { key: parsed.k, id: parsed.i };
}

/** limit 的合法范围是 1..50，超范围直接夹住而不是报错——调用方少写一个判断。 */
export function clampLimit(raw: string | undefined, fallback = 20): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, 1), 50);
}
