import { render } from "preact";
import { QueryClient } from "@tanstack/preact-query";
import { ToastProvider, TooltipProvider, trackPointerOrigin } from "@flygeon/design-system";
import "@flygeon/design-system/styles.css";
import { LocationProvider, QueryClientProvider } from "./lib/preact-bridge";
import { installViewTransitions } from "./lib/vt";
import { SessionProvider, useSession } from "./features/auth/session";
import { RealtimeProvider } from "./features/realtime/provider";
import { initTheme } from "./lib/theme";
import { App } from "./app";

/** 设计系统 peerDependency 是 react，由 @preact/preset-vite 别名到 preact/compat */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
  },
});

initTheme();
trackPointerOrigin();
// 必须早于 render：转场要抢在 preact-iso 的 click 监听之前接管
installViewTransitions();

// 开发期不注册：Vite 的模块请求被 SW 缓存会让热更新失灵
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

/** RealtimeProvider 要 useSession()，而它必须在 SessionProvider 内部，故单独包一层 */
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
