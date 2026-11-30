import type { ComponentType, ReactNode } from "react";
import {
  lazy as PreactLazy,
  LocationProvider as PreactLocationProvider,
  Route as PreactRoute,
  Router as PreactRouter,
  useLocation as usePreactLocation,
} from "preact-iso";
import { QueryClientProvider as PreactQueryClientProvider } from "@tanstack/preact-query";
import type { QueryClient } from "@tanstack/preact-query";

/** 全应用唯一的 Preact→React 类型收敛点：只在这里换四个进入 Preact 世界的组件类型，运行时不变 */

export const LocationProvider = PreactLocationProvider as unknown as ComponentType<{
  scope?: string | RegExp;
  children?: ReactNode;
}>;

export const Router = PreactRouter as unknown as ComponentType<{
  onRouteChange?: (url: string) => void;
  onLoadStart?: (url: string) => void;
  onLoadEnd?: (url: string) => void;
  children?: ReactNode;
}>;

/**
 * preact-iso 的 Context 里本来就有 wasPush（router.js 的 handleNav 按 pushState 置位），
 * 但包自身的类型没声明它，应用层要判断前进/后退只能在这里补一次。
 */
export interface AppLocation {
  url: string;
  path: string;
  query: Record<string, string>;
  wasPush: boolean;
  route: (url: string, replace?: boolean) => void;
  back: () => void;
  forward: () => void;
}

export const useAppLocation = usePreactLocation as unknown as () => AppLocation;

/** preact-iso 路由匹配后 cloneElement 注入 params，屏幕组件从 params 取路径参数 */
export interface RouteContextProps {
  path?: string;
  query?: Record<string, string>;
  params?: Record<string, string>;
  rest?: string;
}

export const Route = PreactRoute as unknown as ComponentType<{
  path?: string;
  default?: boolean;
  component: ComponentType<RouteContextProps>;
}>;

export const QueryClientProvider = PreactQueryClientProvider as unknown as ComponentType<{
  client: QueryClient;
  children?: ReactNode;
}>;

/**
 * 路由级懒加载。preact-iso 的 lazy 只认 default 导出（内部是 `(m && m.default) || m`），
 * 我们的屏都是命名导出，所以 load 允许直接返回组件本身：import(...).then((m) => m.XxxScreen)。
 *
 * 挂起时 Router 会保留上一个路由，所以站内跳转不会闪空白；但**首次访问**没有上一个路由，
 * 命中懒加载屏的深链接会短暂空白（外壳 HTML 里没有骨架），首页与 404 因此保持急加载。
 */
export const lazy = PreactLazy as unknown as (
  load: () => Promise<
    | ComponentType<RouteContextProps>
    | { default: ComponentType<RouteContextProps> }
  >,
) => ComponentType<RouteContextProps>;
