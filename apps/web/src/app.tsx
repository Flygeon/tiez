import { useLocation } from "preact-iso";
import { Route, Router } from "./lib/preact-bridge";
import { Shell } from "./shell/shell";
import { HomeScreen } from "./screens/home";
import { BoardScreen } from "./screens/board";
import { TopicScreen } from "./screens/topic";
import { ComposeScreen } from "./screens/compose";
import { LoginScreen } from "./screens/login";
import { SearchScreen } from "./screens/search";
import { NotificationsScreen } from "./screens/notifications";
import { MessagesScreen } from "./screens/messages";
import { ModerationScreen } from "./screens/moderation";
import { EmbedScreen } from "./screens/embed";
import { EntriesScreen } from "./screens/entries";
import { EntryScreen } from "./screens/entry";
import { EntryEditScreen } from "./screens/entry-edit";
import { InsightsScreen } from "./screens/insights";
import { ProfileScreen } from "./screens/profile";
import { WalletScreen } from "./screens/wallet";
import { SettingsScreen } from "./screens/settings";
import { AdminScreen } from "./screens/admin";
import { ForgotPasswordScreen } from "./screens/forgot-password";
import { ResetPasswordScreen } from "./screens/reset-password";
import { VerifyEmailScreen } from "./screens/verify-email";
import { ConfirmEmailScreen } from "./screens/confirm-email";
import { NotFoundScreen } from "./screens/not-found";

/**
 * 路由表。与 spec.md 7.1 对齐。
 *
 * 顺序无关：preact-iso 按声明顺序逐个试匹配，:id 不会吞掉 /new 之类
 * 具体路径 —— 但如果之后要加 /t/new 这种字面量路径，必须排在 /t/:id 之前。
 */

/** 登录屏的两个入口。preact-iso 的 Route 不传自定义 prop，所以各包一层。 */
function LoginRoute() {
  return <LoginScreen mode="login" />;
}

function RegisterRoute() {
  return <LoginScreen mode="register" />;
}

/**
 * 登录与注册不套外壳（spec 7.2）。
 *
 * 这两屏是「还没有身份」的状态：侧栏里的「我参与的」「未读 12」，
 * 顶栏的「发新帖」，此刻全是空承诺。等他真的登录进来，外壳自然出现。
 *
 * 判定放这里而不是各自屏内：外壳归属是路由的属性，不是屏幕的属性。
 * 屏幕自己决定要不要外壳，会让同一个外壳在十处被引用十次。
 */
/**
 * 不套外壳的路径。
 *
 * - /login /register：还没有身份，侧栏里的「我参与的」「未读」都是空承诺。
 * - /embed/*：嵌入方要的是一张卡片，多一条侧栏就等于让它在别人的页面里
 *   占掉两倍宽度。这一屏的高度会被 postMessage 报给宿主，多任何东西都会撑高它。
 * - /forgot-password /reset-password /verify-email /confirm-email：来这几页的人多半
 *   正掉在外面（忘密码、在另一台设备上点邮件），给他一条「我参与的」侧栏没有意义。
 */
function isBarePath(path: string): boolean {
  return (
    path === "/login" ||
    path === "/register" ||
    path === "/forgot-password" ||
    path === "/reset-password" ||
    path === "/verify-email" ||
    path === "/confirm-email" ||
    path.startsWith("/embed/")
  );
}

export function App() {
  const { path } = useLocation();
  const bare = isBarePath(path);

  const routes = (
    <Router>
      <Route path="/" component={HomeScreen} />
      <Route path="/b/:slug" component={BoardScreen} />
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
      <Route path="/wallet" component={WalletScreen} />
      <Route path="/settings" component={SettingsScreen} />
      <Route path="/admin" component={AdminScreen} />
      {/*
        没有 /p/:id/edit 这条路由：楼层编辑已经在主题详情页用 Dialog 完成，
        单独开一页反而会把用户从讨论上下文里带走。
        这是对 spec 7.1 的有意偏离，已同步到 spec。
      */}
      <Route path="/embed/t/:id" component={EmbedScreen} />

      {/*
        条目的三条路由，**顺序有意义**：
        /w/new 与 /w/:slug/edit 必须排在 /w/:slug 之前，否则 preact-iso 会先
        用 /w/:slug 匹配到 "new" 和 "xxx"，把它当成 slug 交给详情屏。
        这是 preact-iso「按声明顺序逐个试匹配」的直接后果。
      */}
      <Route path="/w" component={EntriesScreen} />
      <Route path="/w/new" component={EntryEditScreen} />
      <Route path="/w/:slug/edit" component={EntryEditScreen} />
      <Route path="/w/:slug" component={EntryScreen} />
      {/*
        登录与注册共用一屏，靠 component 上挂的默认值区分会拿到 undefined，
        所以用一个极薄的包装传入 mode —— 比在组件里读 location 更直接。
      */}
      <Route path="/login" component={LoginRoute} />
      <Route path="/register" component={RegisterRoute} />
      <Route path="/forgot-password" component={ForgotPasswordScreen} />
      <Route path="/reset-password" component={ResetPasswordScreen} />
      <Route path="/verify-email" component={VerifyEmailScreen} />
      <Route path="/confirm-email" component={ConfirmEmailScreen} />
      <Route default component={NotFoundScreen} />
    </Router>
  );

  if (bare) return routes;
  return <Shell>{routes}</Shell>;
}
