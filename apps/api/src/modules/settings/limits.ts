import type { FastifyRequest } from "fastify";
import { SESSION_COOKIE } from "../../lib/session.ts";
import { getSettingsSnapshot } from "./service.ts";

/** 限速参数用函数在请求时取值，scale 给更重的端点，按基准的一半走。 */
export interface RouteRateLimit {
  max: (request: FastifyRequest) => number;
  timeWindow: () => number;
  allowList: () => boolean;
}

export function publicRateLimit(scale = 1): RouteRateLimit {
  return {
    /** 带会话 cookie 的请求放宽 authMultiplier 倍；这里只看有没有 cookie，不验证身份。 */
    max: (request) => {
      const settings = getSettingsSnapshot();
      const signedIn = Boolean(request.cookies?.[SESSION_COOKIE]);
      const multiplier = signedIn ? settings.rateLimitAuthMultiplier : 1;
      return Math.max(1, Math.floor(settings.rateLimitMax * scale * multiplier));
    },
    timeWindow: () => getSettingsSnapshot().rateLimitWindowMs,
    // allowList 返回 true 表示「不限」。后台关掉限速时整条准入直接放行。
    allowList: () => !getSettingsSnapshot().rateLimitEnabled,
  };
}
