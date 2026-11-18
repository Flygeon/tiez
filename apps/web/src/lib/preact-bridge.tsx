import type { ComponentType, ReactNode } from "react";
import {
  LocationProvider as PreactLocationProvider,
  Route as PreactRoute,
  Router as PreactRouter,
} from "preact-iso";
import { QueryClientProvider as PreactQueryClientProvider } from "@tanstack/preact-query";
import type { QueryClient } from "@tanstack/preact-query";

/**
 * 这里放的是全应用唯一一处「Preact 类型 → React 类型」的收敛点。
 *
 * 为什么会有这个问题：设计系统（packages/design-system）是用 React 类型写的
 * ——它声明 props 用的是 React.ReactNode、React.AnchorHTMLAttributes 之类。
 * 而 preact-iso 与 @tanstack/preact-query 是 Preact 原生库，它们的组件返回
 * preact 的 VNode。两套 VNode 分属不同命名空间，一个 JSX 声明里不可能同时成立：
 * 要么设计系统的 children 类型报错，要么 Preact 组件报 TS2786。
 *
 * 取舍：应用代码与设计系统共用 React 的 JSX 类型（设计系统是 UI 的主体，38 个组件
 * 都按这套写），只在下面这四个「进入 Preact 世界」的组件上换一次类型。
 * 运行时没有任何变化——换掉的只是 TypeScript 眼里的签名，组件还是原来那个。
 *
 * 只有 JSX 元素需要这样处理。hooks（useLocation、useRoute、useQuery、useMutation…）
 * 返回的都是普通对象，类型天然通用，直接 import 用即可。
 */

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
 * 路由匹配成功后 preact-iso 会 cloneElement 注入这批 props
 * （node_modules/preact-iso/src/router.js:169-176）。
 * 屏幕组件要用路径参数时，从 params 取 —— 例如 /t/:id 就是 params.id。
 */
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
