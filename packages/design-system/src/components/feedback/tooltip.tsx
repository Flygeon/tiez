import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cn } from "../../lib/utils";

export const TooltipProvider = TooltipPrimitive.Provider;

/** Radix 在 pointerdown/click 各关一次，openOnClick 记录按下前开态再取反，clickClosedRef 挡住关闭后的 hover 重开 */
export interface TooltipProps
  extends React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Root> {
  /** Open on click (and close on a second click) in addition to hover. */
  openOnClick?: boolean;
}

interface TooltipClickContextValue {
  /** Remember the open state before Radix reacts to the press. */
  capture: () => void;
  /** Commit the opposite of the captured state. */
  toggle: () => void;
  /** Re-allow hover-open after a click-to-close. */
  releaseHover: () => void;
}

const TooltipClickContext = React.createContext<TooltipClickContextValue | null>(null);
TooltipClickContext.displayName = "TooltipClickContext";

export function Tooltip({
  openOnClick = false,
  open,
  onOpenChange,
  defaultOpen = false,
  ...props
}: TooltipProps) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultOpen);
  // 镜像本组件最后提交的值：click 处理器先于重渲染，不能读闭包里的 state
  const openRef = React.useRef(open ?? defaultOpen);
  const capturedRef = React.useRef(false);
  // Set while a click has closed the tooltip and the pointer has not left.
  const clickClosedRef = React.useRef(false);

  const isControlled = open !== undefined;
  const current = isControlled ? open : uncontrolled;

  const commit = React.useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolled(next);
      openRef.current = next;
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  const clickContext = React.useMemo<TooltipClickContextValue | null>(() => {
    if (!openOnClick) return null;
    return {
      capture: () => {
        capturedRef.current = openRef.current;
      },
      toggle: () => {
        const next = !capturedRef.current;
        clickClosedRef.current = !next;
        commit(next);
      },
      releaseHover: () => {
        clickClosedRef.current = false;
      },
    };
  }, [openOnClick, commit]);

  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      // Swallow the hover-driven reopen that follows a click-to-close.
      if (next && clickClosedRef.current) return;
      commit(next);
    },
    [commit],
  );

  /** 必须受控：非受控的开态通知延到 useEffect 才发 TOOLTIP_OPEN，刚打开的气泡会被兄弟关闭逻辑一并关掉 */
  return (
    <TooltipClickContext.Provider value={clickContext}>
      <TooltipPrimitive.Root
        {...props}
        open={current}
        onOpenChange={handleOpenChange}
      />
    </TooltipClickContext.Provider>
  );
}
Tooltip.displayName = "Tooltip";

export const TooltipTrigger = React.forwardRef<
  React.ComponentRef<typeof TooltipPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Trigger>
>(({ onPointerDown, onClick, onPointerLeave, ...props }, ref) => {
  const click = React.useContext(TooltipClickContext);

  return (
    <TooltipPrimitive.Trigger
      ref={ref}
      onPointerDown={
        click === null
          ? onPointerDown
          : (event) => {
              click.capture();
              onPointerDown?.(event);
            }
      }
      onClick={
        click === null
          ? onClick
          : (event) => {
              onClick?.(event);
              click.toggle();
            }
      }
      onPointerLeave={
        click === null
          ? onPointerLeave
          : (event) => {
              click.releaseHover();
              onPointerLeave?.(event);
            }
      }
      {...props}
    />
  );
});
TooltipTrigger.displayName = "TooltipTrigger";

export const TooltipContent = React.forwardRef<
  React.ComponentRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 6, ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      className={cn(
        "z-50 overflow-hidden rounded-sm border border-border bg-popover px-2 py-1",
        "text-2xs font-medium text-popover-foreground shadow-md",
        "data-[state=closed]:animate-fade-out data-[state=delayed-open]:animate-fade-in",
        "data-[state=instant-open]:animate-fade-in",
        className,
      )}
      {...props}
    />
  </TooltipPrimitive.Portal>
));
TooltipContent.displayName = "TooltipContent";
