import { useEffect, useRef } from "react";
import { lazy, Route, Router, useAppLocation } from "./lib/preact-bridge";
import { finishViewTransition, setNavigator } from "./lib/vt";
import { Shell } from "./shell/shell";
import { HomeScreen } from "./screens/home";
import { NotFoundScreen } from "./screens/not-found";

/**
 * 路由表与 spec.md 7.1 对齐；preact-iso 按声明顺序匹配，字面量路径必须排在 /t/:id 之前。
 *
 * 首页与 404 保持静态 import：外壳 HTML 里只有一个空的 #root，首屏与兜底屏若也懒加载，
 * 首次访问会先白一下。其余屏按路由切包，管理后台也只进管理员的路由包。
 */
const BoardScreen = lazy(() => import("./screens/board").then((m) => m.BoardScreen));
const TagScreen = lazy(() => import("./screens/tag").then((m) => m.TagScreen));
const TopicScreen = lazy(() => import("./screens/topic").then((m) => m.TopicScreen));
const ComposeScreen = lazy(() => import("./screens/compose").then((m) => m.ComposeScreen));
const SearchScreen = lazy(() => import("./screens/search").then((m) => m.SearchScreen));
const NotificationsScreen = lazy(() =>
  import("./screens/notifications").then((m) => m.NotificationsScreen),
);
const MessagesScreen = lazy(() =>
  import("./screens/messages").then((m) => m.MessagesScreen),
);
const ModerationScreen = lazy(() =>
  import("./screens/moderation").then((m) => m.ModerationScreen),
);
const EmbedScreen = lazy(() => import("./screens/embed").then((m) => m.EmbedScreen));
const InsightsScreen = lazy(() => import("./screens/insights").then((m) => m.InsightsScreen));
const ProfileScreen = lazy(() => import("./screens/profile").then((m) => m.ProfileScreen));
const SettingsScreen = lazy(() => import("./screens/settings").then((m) => m.SettingsScreen));
const BookmarksScreen = lazy(() => import("./screens/bookmarks").then((m) => m.BookmarksScreen));
const ActivityScreen = lazy(() => import("./screens/activity").then((m) => m.ActivityScreen));
const LeaderboardScreen = lazy(() =>
  import("./screens/leaderboard").then((m) => m.LeaderboardScreen),
);
const ShopScreen = lazy(() => import("./screens/shop").then((m) => m.ShopScreen));
const TrustCenterScreen = lazy(() =>
  import("./screens/trust-center").then((m) => m.TrustCenterScreen),
);
const TrustMatrixScreen = lazy(() =>
  import("./screens/trust-matrix").then((m) => m.TrustMatrixScreen),
);
const AdminScreen = lazy(() => import("./screens/admin").then((m) => m.AdminScreen));
const ForgotPasswordScreen = lazy(() =>
  import("./screens/forgot-password").then((m) => m.ForgotPasswordScreen),
);
const ResetPasswordScreen = lazy(() =>
  import("./screens/reset-password").then((m) => m.ResetPasswordScreen),
);
/** 登录屏的两个入口。preact-iso 的 Route 不传自定义 prop，所以各包一层。 */
const LoginRoute = lazy(async () => {
  const { LoginScreen } = await import("./screens/login");
  return () => <LoginScreen mode="login" />;
});

const RegisterRoute = lazy(async () => {
  const { LoginScreen } = await import("./screens/login");
  return () => <LoginScreen mode="register" />;
});

/** 登录、注册、嵌入与找回密码等屏不套外壳；外壳归属是路由属性，不是屏幕属性 */
function isBarePath(path: string): boolean {
  return (
    path === "/login" ||
    path === "/register" ||
    path === "/forgot-password" ||
    path === "/reset-password" ||
    path.startsWith("/embed/")
  );
}

export function App() {
  const { path, route, wasPush } = useAppLocation();
  const contentRef = useRef<HTMLDivElement>(null);
  const bare = isBarePath(path);

  // App 活到进程结束，不需要清空；route 每次导航换身份，故跟着走
  useEffect(() => {
    setNavigator(route);
  }, [route]);

  /**
   * 只在路由真正提交后动手：懒加载屏挂起期间 Router 还渲染着旧页，
   * 提早播动画会动在旧内容上，新内容反而硬切。
   */
  const handleRouteChange = () => {
    const el = contentRef.current;
    if (!el) return;
    // 滚动容器是外壳的 <main>，不是 window：不归零会把上一页的 offset 带进新页
    if (wasPush) {
      const scroller = el.closest("main");
      if (scroller) scroller.scrollTop = 0;
    }
    // 转场中由 View Transitions 负责过渡；再叠一层淡入会让新快照的起点是透明的
    if (finishViewTransition()) return;
    el.classList.remove("fds-page-enter");
    void el.offsetWidth;
    el.classList.add("fds-page-enter");
  };

  const routes = (
    <Router onRouteChange={handleRouteChange}>
      <Route path="/" component={HomeScreen} />
      <Route path="/b/:slug" component={BoardScreen} />
      <Route path="/tags/:slug" component={TagScreen} />
      <Route path="/t/:id" component={TopicScreen} />
      <Route path="/new" component={ComposeScreen} />
      <Route path="/search" component={SearchScreen} />
      <Route path="/notifications" component={NotificationsScreen} />
      {/* /messages 是路由前缀，不是独立屏：没带 handle 时右侧提示从左边选一个。 */}
      <Route path="/messages" component={MessagesScreen} />
      <Route path="/messages/:handle" component={MessagesScreen} />
      <Route path="/moderation" component={ModerationScreen} />
      <Route path="/insights" component={InsightsScreen} />
      <Route path="/u/:handle" component={ProfileScreen} />
      <Route path="/trust" component={TrustCenterScreen} />
      <Route path="/trust/matrix" component={TrustMatrixScreen} />
      <Route path="/bookmarks" component={BookmarksScreen} />
      <Route path="/activity" component={ActivityScreen} />
      <Route path="/leaderboard" component={LeaderboardScreen} />
      <Route path="/shop" component={ShopScreen} />
      <Route path="/settings" component={SettingsScreen} />
      <Route path="/admin" component={AdminScreen} />
      {/* 没有 /p/:id/edit：楼层编辑在主题详情页用 Dialog 完成，是对 spec 7.1 的有意偏离 */}
      <Route path="/embed/t/:id" component={EmbedScreen} />

      {/* 登录与注册共用一屏，用极薄的包装传入 mode，避免在组件里读 location */}
      <Route path="/login" component={LoginRoute} />
      <Route path="/register" component={RegisterRoute} />
      <Route path="/forgot-password" component={ForgotPasswordScreen} />
      <Route path="/reset-password" component={ResetPasswordScreen} />
      <Route default component={NotFoundScreen} />
    </Router>
  );

  if (bare) return routes;
  return <Shell contentRef={contentRef}>{routes}</Shell>;
}
