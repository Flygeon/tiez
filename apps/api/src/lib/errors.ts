/**
 * 全站错误码。客户端只认 code，不认 message —— message 是给人看的，
 * 会随文案调整变化；code 是契约的一部分，改它等于改 API。
 * 这张表与 spec.md 第 6.1 节一一对应。
 */
export const ERROR_CODES = {
  UNAUTHORIZED: "unauthorized",
  FORBIDDEN: "forbidden",
  NOT_FOUND: "not_found",
  VALIDATION_FAILED: "validation_failed",
  CONFLICT: "conflict",
  RATE_LIMITED: "rate_limited",
  /** 主题已锁定，不能再发新楼层。与 forbidden 分开：锁定不是权限问题。 */
  LOCKED: "locked",
  /** 账号被禁言。与 forbidden 分开：用户在别的主题里仍然可以正常发言。 */
  SUSPENDED: "suspended",
  INTERNAL: "internal",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  validation_failed: 422,
  conflict: 409,
  rate_limited: 429,
  locked: 409,
  suspended: 403,
  internal: 500,
};

export interface FieldError {
  field: string;
  message: string;
}

/**
 * 业务错误。抛出它的地方不用关心 HTTP 状态码，
 * 由顶层的错误处理器按 code 映射，避免状态码散落在业务代码里。
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly fieldErrors?: FieldError[];

  constructor(code: ErrorCode, message: string, fieldErrors?: FieldError[]) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.fieldErrors = fieldErrors;
  }
}

export const unauthorized = (message = "请先登录") => new AppError(ERROR_CODES.UNAUTHORIZED, message);
export const forbidden = (message = "没有权限") => new AppError(ERROR_CODES.FORBIDDEN, message);
export const notFound = (message = "不存在") => new AppError(ERROR_CODES.NOT_FOUND, message);
export const conflict = (message: string) => new AppError(ERROR_CODES.CONFLICT, message);
export const validationFailed = (message: string, fieldErrors?: FieldError[]) =>
  new AppError(ERROR_CODES.VALIDATION_FAILED, message, fieldErrors);
export const locked = (message = "主题已锁定") => new AppError(ERROR_CODES.LOCKED, message);
export const suspended = (message = "账号已被禁言") => new AppError(ERROR_CODES.SUSPENDED, message);
