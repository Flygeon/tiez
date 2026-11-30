/**
 * 浮层「从哪来回哪去」的原点：记下触发它的那个点，再换算成元素内的局部坐标。
 * 只在 pointerdown 与键盘触发时记录，别的来源一律让 CSS 兜底到中心。
 */

interface PointerOrigin {
  x: number;
  y: number;
  time: number;
}

/** 键盘打开浮层时，指针可能停在几秒前、屏幕另一端的位置——过期坐标宁可不用。 */
const ORIGIN_MAX_AGE_MS = 1000;

/**
 * 只有按钮类元素才可能是浮层触发器。
 * 少了这一道判断，正文输入框里每敲一个空格都会走一次 getBoundingClientRect()——
 * 那是一次强制同步布局，写长帖时会明显掉帧。
 */
const TRIGGER_SELECTOR = 'button, [role="button"], a[href]';

let lastOrigin: PointerOrigin | null = null;

/** 弹窗内部的按下不算出发点，否则关窗动画会被自己的关闭按钮引走。 */
function insideDialog(node: EventTarget | null): boolean {
  return node instanceof Element && node.closest('[role="dialog"]') !== null;
}

export function trackPointerOrigin(): () => void {
  const onPointerDown = (event: PointerEvent) => {
    if (!event.isTrusted || insideDialog(event.target)) return;
    lastOrigin = { x: event.clientX, y: event.clientY, time: performance.now() };
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.isTrusted || (event.key !== "Enter" && event.key !== " ")) return;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || insideDialog(active)) return;
    if (!active.matches(TRIGGER_SELECTOR)) return;
    const rect = active.getBoundingClientRect();
    lastOrigin = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      time: performance.now(),
    };
  };

  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("keydown", onKeyDown, true);
  return () => {
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("keydown", onKeyDown, true);
  };
}

/**
 * 把最后一次触发点写成 --fds-origin-x/y（元素内局部坐标）。
 * 取不到可信原点就不写，让 fds.css 的 50% 50% 生效。
 */
export function applyOrigin(el: HTMLElement): void {
  if (!lastOrigin || performance.now() - lastOrigin.time > ORIGIN_MAX_AGE_MS) return;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  el.style.setProperty("--fds-origin-x", `${lastOrigin.x - rect.left}px`);
  el.style.setProperty("--fds-origin-y", `${lastOrigin.y - rect.top}px`);
}
