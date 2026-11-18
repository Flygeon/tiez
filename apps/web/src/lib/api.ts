/**
 * 与 API 的唯一通道。
 *
 * 前端不认识数据库，也不自己拼 SQL；它只知道第 6 节的 HTTP 契约。
 * 所有请求都写相对路径（/api/...），由 Vite 的 proxy 转到 API 进程 ——
 * 这样浏览器眼里永远是同源请求：不触发 CORS 预检，cookie 同站，域名换了也成立。
 */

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

/**
 * 把一次 fetch 的结果翻译成「值或异常」。
 *
 * fetch 只在网络层失败时 reject；4xx / 5xx 是 resolve 的。
 * 不在这里把非 2xx 转成异常的话，调用方会拿到一个「成功」的空对象。
 */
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
    // 同源请求默认就会带上 cookie，但显式写出来是为了让后面加跨域部署时不用回头改。
    credentials: "same-origin",
    signal,
  });
  return unwrap<T>(response);
}

/**
 * CSRF 令牌缓存。
 *
 * 存内存不存 cookie：cookie 会被浏览器自动发送，那样就不构成
 * 「只有我这一页能拿到」的证明 —— 而这正是 CSRF 令牌要证明的东西。
 * 页面刷新后重新取一次，代价是一个来回。
 */
let csrfToken: string | null = null;
let csrfPending: Promise<string | null> | null = null;

/**
 * 取（或复用）CSRF 令牌。
 *
 * 用 pending Promise 合并并发请求：一屏同时发 3 个写请求时，
 * 不该去取 3 次令牌 —— 那既浪费又会因为「每次生成新令牌」
 * 让前两个请求的令牌立刻失效。
 */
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

/**
 * 上传一个文件。
 *
 * 单独一个函数而不是塞进 apiSend：multipart 的 Content-Type 必须由浏览器
 * 自己写（里面带 boundary），手写一个 application/json 会让整个请求失效。
 */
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

/**
 * 写操作的统一入口。
 *
 * 写成 mutation 而不是给每个接口各来一个函数，是因为「带上 cookie、
 * 带上 CSRF 令牌、设为 JSON、把错误翻成 ApiError」这几件事对每个写接口都一样。
 * 各写一遍的话，早晚有一个忘了其中一项，而那一项失效是静默的。
 *
 * body 可以是 undefined（DELETE 与某些空 body 的 POST）。
 */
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

  /**
   * 403 且带 validation_failed：说明 CSRF 令牌过期或无效。
   * 丢掉缓存，下次请求会重新取 —— 用户不必手动刷新页面。
   */
  if (response.status === 403) {
    resetCsrfToken();
  }

  return unwrap<T>(response);
}
