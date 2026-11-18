import type { FastifyRequest } from "fastify";
import { SESSION_COOKIE } from "../../lib/session.ts";
import { getSettingsSnapshot } from "./service.ts";

/**
 * 限速参数的「活的」版本。
 *
 * 为什么不能像以前那样写一个常量对象：
 * 后台可以改限速的时间窗与次数，而路由的 config 是在注册时定下的。
 * @fastify/rate-limit 的 max / timeWindow / allowList 都允许传函数，
 * 于是把「取值」推迟到每个请求到达时，改完设置立刻生效（受 30 秒缓存约束）。
 *
 * scale 是给「更重的端点」用的：详情页要连楼层，同样 60 次/分钟对数据库的
 * 压力是完全不同量级，所以它按基准的一半走。
 */
export interface RouteRateLimit {
  max: (request: FastifyRequest) => number;
  timeWindow: () => number;
  allowList: () => boolean;
}

export function publicRateLimit(scale = 1): RouteRateLimit {
  return {
    /**
     * 带会话 cookie 的请求放宽 authMultiplier 倍。
     *
     * 这里只「看有没有 cookie」，不验证它 —— 限速是粗粒度的防刷闸门，
     * 不是鉴权。真正的身份判断在每个路由自己的 preHandler 里。
     * 伪造一个假 cookie 换到更宽的桶没有任何收益（宽的那个桶照样有限），
     * 所以不值得为它每次请求多查一次库。
     */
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
