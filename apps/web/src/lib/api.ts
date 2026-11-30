/** 前端只认 HTTP 契约，所有请求走相对路径由 Vite proxy 转，浏览器同源不触发 CORS */

/** API 的错误响应体形状。见 6.1 的错误码表。 */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    fieldErrors?: Array<{ field: string; message: string }>;
  };
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: Array<{ field: string; message: string }>;

  constructor(status: number, code: string, message: string, fieldErrors?: Array<{ field: string; message: string }>) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors ?? [];
  }
}

/** fetch 只在网络层失败时 reject，4xx/5xx 是 resolve 的，非 2xx 必须在这里转成异常 */
async function unwrap<T>(response: Response): Promise<T> {
  // 204 没有响应体，直接 text() 会得到空串，后面 JSON.parse 会抛。
  if (response.status === 204) return undefined as T;

  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      throw new ApiError(response.status, "invalid_response", "服务端返回了无法解析的内容");
    }
  }

  if (!response.ok) {
    const errorBody = body as ApiErrorBody | null;
    const error = errorBody?.error;
    throw new ApiError(
      response.status,
      error?.code ?? "internal",
      error?.message ?? `请求失败（${response.status}）`,
      error?.fieldErrors,
    );
  }

  return body as T;
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: "GET",
    headers: { Accept: "application/json" },
    credentials: "same-origin",
    signal,
  });
  return unwrap<T>(response);
}

/** CSRF 令牌只存内存不存 cookie，页面刷新后重新取一次 */
let csrfToken: string | null = null;
let csrfPending: Promise<string | null> | null = null;

/** 用 pending Promise 合并并发取令牌，否则每次生成新令牌会让前两个请求失效 */
async function ensureCsrfToken(): Promise<string | null> {
  if (csrfToken) return csrfToken;
  if (csrfPending) return csrfPending;

  csrfPending = (async () => {
    try {
      const response = await fetch("/api/csrf-token", {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { token?: string };
      csrfToken = data.token ?? null;
      return csrfToken;
    } catch {
      return null;
    } finally {
      csrfPending = null;
    }
  })();

  return csrfPending;
}

/** 会话变化（登录/登出）后丢弃旧令牌：它绑在旧会话的 secret 上。 */
export function resetCsrfToken(): void {
  csrfToken = null;
  csrfPending = null;
}

/** multipart 的 Content-Type 必须由浏览器写（带 boundary），不能套用 apiSend 的 JSON 头 */
export async function apiUpload<T>(path: string, file: File): Promise<T> {
  const token = await ensureCsrfToken();
  const body = new FormData();
  body.append("file", file);

  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers["X-CSRF-Token"] = token;

  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers,
    body,
  });

  if (response.status === 403) resetCsrfToken();

  return unwrap<T>(response);
}

/** 写操作统一入口：带 cookie、CSRF 令牌、JSON 与统一的 ApiError；body 可为 undefined */
export async function apiSend<T>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<T> {
  const token = await ensureCsrfToken();

  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers["X-CSRF-Token"] = token;

  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  /** 403 且 validation_failed 说明 CSRF 令牌失效，丢掉缓存让下次重新取 */
  if (response.status === 403) {
    resetCsrfToken();
  }

  return unwrap<T>(response);
}
