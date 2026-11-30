/**
 * 跨路由共享元素（View Transitions）：被点的列表行与主题页标题互为同一条 morph 路径。
 *
 * 只有浏览器支持且没开减动效时才接管导航，其余情况一律不干预——导航仍由 preact-iso 处理。
 * 接管是必须的：View Transitions 的「旧快照」在下一个渲染机会才截，若让 preact-iso 先更新
 * DOM，截到的就已经是新页面，配对必然失败。
 */

type Navigate = (url: string) => void;
type ViewTransitionLike = { finished: Promise<void> };
type StartViewTransition = (callback: () => Promise<void>) => ViewTransitionLike;

const HERO_NAME = "thread-hero";

/** 路由迟迟不提交也要把 promise 收掉：否则整页卡在转场里，连点击都会失效。 */
const COMMIT_TIMEOUT_MS = 1500;

const startViewTransition: StartViewTransition | null = (() => {
  if (typeof document === "undefined") return null;
  const candidate = (document as Document & { startViewTransition?: StartViewTransition })
    .startViewTransition;
  return typeof candidate === "function" ? (candidate.bind(document) as StartViewTransition) : null;
})();

let navigate: Navigate | null = null;
let resolveCommit: (() => void) | null = null;
let heroThreadNumber: number | null = null;
let heroTitle: string | null = null;
let replayingPopState = false;

/** App 把 preact-iso 的 route 注进来，避免在这里另写一套跳转 */
export function setNavigator(fn: Navigate | null): void {
  navigate = fn;
}

/**
 * 悬停即预加载主题页 chunk：首帧若是骨架，hero 就没有可配对的标题节点。
 * 模块加载成功后就置位，不然每划过一行都会再走一遍 Vite 的预加载辅助函数。
 */
let topicScreenLoaded = false;
export function preloadTopicScreen(): void {
  if (topicScreenLoaded) return;
  topicScreenLoaded = true;
  import("../screens/topic").catch(() => {
    // 失败就把标志放回去，下一次悬停还有机会重试
    topicScreenLoaded = false;
  });
}

/** 主题页挂载时记住自己是谁，返回列表时那一行才知道该接住这个 hero */
export function rememberHeroThread(threadNumber: number): void {
  heroThreadNumber = threadNumber;
}

export function heroNameFor(threadNumber: number): string | undefined {
  return heroThreadNumber === threadNumber ? HERO_NAME : undefined;
}

/** 主题页首帧的标题占位：点击那一刻从列表行上取到的，比等接口快一整轮 */
export function heroPreviewTitle(threadNumber: number): string | undefined {
  return heroThreadNumber === threadNumber ? (heroTitle ?? undefined) : undefined;
}

/** 路由提交、DOM 落地后调用；返回 true 表示确实处在转场中 */
export function finishViewTransition(): boolean {
  const done = resolveCommit;
  resolveCommit = null;
  if (!done) return false;
  done();
  return true;
}

function reducedMotion(): boolean {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function nameHero(el: Element | null): void {
  // 上一次转场留下的名字必须先清掉，同页出现两个同名元素会让浏览器丢弃其中一个
  for (const stale of document.querySelectorAll<HTMLElement>("[data-hero-thread]")) {
    stale.style.viewTransitionName = "";
  }
  if (el instanceof HTMLElement) el.style.viewTransitionName = HERO_NAME;
}

function runTransition(nav: () => void): void {
  // 连点或连按返回时会有第二场挤进来：先把上一场的 promise 收掉，否则它会永远悬着
  if (resolveCommit) finishViewTransition();
  if (!startViewTransition) {
    nav();
    return;
  }
  let ran = false;
  try {
    startViewTransition(
      () =>
        new Promise<void>((resolve) => {
          const timer = setTimeout(() => finishViewTransition(), COMMIT_TIMEOUT_MS);
          resolveCommit = () => {
            clearTimeout(timer);
            resolve();
          };
          ran = true;
          nav();
        }),
    );
  } catch {
    // 转场没起来也必须把导航做完，否则用户点了没反应
    if (!ran) nav();
  }
}

/**
 * 在 window 冒泡阶段接管链接点击：此时 React 的 onClick 都跑完了，
 * stopImmediatePropagation 只会挡掉 preact-iso 注册在同一个节点上的那个监听。
 */
export function installViewTransitions(): () => void {
  if (!startViewTransition || typeof window === "undefined") return () => {};

  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || replayingPopState || !navigate) return;
    if (reducedMotion()) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) {
      return;
    }

    // 用 closest 而不是 composedPath：后者每次点击都要为整条祖先链分配一个数组
    const clickTarget = event.target;
    const link =
      clickTarget instanceof Element ? clickTarget.closest<HTMLAnchorElement>("a[href]") : null;
    if (!link || link.origin !== location.origin) return;
    if (link.hasAttribute("download")) return;
    if (!/^(_?self)?$/i.test(link.target)) return;
    const href = link.getAttribute("href") ?? "";
    if (href.startsWith("#")) return;
    const url = link.href.replace(location.origin, "");
    if (url === location.pathname + location.search) return;

    // 资格判定与 preact-iso 的 handleNav 完全一致：能走到这里的链接它本来也会接走
    event.preventDefault();
    event.stopImmediatePropagation();

    const row = link.hasAttribute("data-hero-link")
      ? link.closest<HTMLElement>("[data-hero-thread]")
      : null;

    const target = url;
    /**
     * 没有配对元素时不要起整页转场：浏览器会把新旧两页各截一张图做加性混合，
     * 叠出文字重影（侧栏、标签页切换最明显），而这场转场本来就没有可配对的东西。
     * 主题页自身带 thread-hero、返回列表时由列表行接住，所以从 /t/ 离开仍要转场。
     */
    if (!row && !location.pathname.startsWith("/t/")) {
      navigate?.(target);
      return;
    }

    if (row) {
      heroThreadNumber = Number(row.dataset.heroThread);
      heroTitle = row.dataset.heroTitle ?? null;
    }
    nameHero(row);

    runTransition(() => navigate?.(target));
  };

  const onPopState = (event: PopStateEvent) => {
    if (replayingPopState || !navigate || reducedMotion()) return;
    event.stopImmediatePropagation();
    runTransition(() => {
      replayingPopState = true;
      try {
        dispatchEvent(new PopStateEvent("popstate", { state: event.state }));
      } finally {
        replayingPopState = false;
      }
    });
  };

  window.addEventListener("click", onClick);
  window.addEventListener("popstate", onPopState);
  return () => {
    window.removeEventListener("click", onClick);
    window.removeEventListener("popstate", onPopState);
  };
}
