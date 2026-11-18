import { render } from "preact";
import { QueryClient } from "@tanstack/preact-query";
import { ToastProvider, TooltipProvider } from "@flygeon/design-system";
import "@flygeon/design-system/styles.css";
import { LocationProvider, QueryClientProvider } from "./lib/preact-bridge";
import { SessionProvider, useSession } from "./features/auth/session";
import { RealtimeProvider } from "./features/realtime/provider";
import { App } from "./app";

/**
 * 设计系统的 peerDependency 是 react，这里靠 preact/compat 满足：
 * @preact/preset-vite 默认 reactAliasesEnabled，把 react / react-dom 别名到 preact/compat。
 * 所以从 "preact" 取 render、从 "@tanstack/preact-query" 取 QueryClient 是原生的，
 * 而 "@flygeon/design-system" 内部的 import "react" 已经被别名接走了。
 *
 * JSX 类型层的桥接在 lib/preact-bridge.tsx，那里写了为什么需要它。
 */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
  },
});

const params = new URLSearchParams(window.location.search);
const theme = params.get("theme");
if (theme === "dark") {
  document.documentElement.classList.add("dark");
} else if (theme === "light") {
  document.documentElement.classList.remove("dark");
}

/**
 * 把「是否登录」交给 RealtimeProvider，再包住整个应用。
 *
 * 单独立一个组件是因为 RealtimeProvider 需要 useSession()，
 * 而 useSession() 必须在 SessionProvider 内部才能读 ——
 * 直接写在 main 的 JSX 里会让两层的顺序变得不明显。
 */
function RealtimeBridge({ children }: { children: React.ReactNode }) {
  // 只有登录用户才建 SSE 连接：/api/events 要求登录，未登录硬连只会反复 401。
  const { user } = useSession();
  return <RealtimeProvider enabled={Boolean(user)}>{children}</RealtimeProvider>;
}

const container = document.getElementById("root");
if (!container) {
  throw new Error("找不到挂载节点 #root");
}

render(
  <QueryClientProvider client={queryClient}>
    <TooltipProvider delayDuration={400} skipDelayDuration={100}>
      <ToastProvider>
        <LocationProvider>
          <SessionProvider>
            <RealtimeBridge>
              <App />
            </RealtimeBridge>
          </SessionProvider>
        </LocationProvider>
      </ToastProvider>
    </TooltipProvider>
  </QueryClientProvider>,
  container,
);
