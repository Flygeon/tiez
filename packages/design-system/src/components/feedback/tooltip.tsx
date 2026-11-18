import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cn } from "../../lib/utils";

export const TooltipProvider = TooltipPrimitive.Provider;

/**
 * Radix closes a tooltip on `pointerdown` and again on `click`, and it flags
 * the trigger as "pointer down" so the focus that follows does not reopen it.
 * Clicking a trigger therefore makes the tooltip vanish, and it stays gone
 * until the pointer leaves and re-enters — on a touch screen it never appears
 * at all, since hover is the only way in.
 *
 * `openOnClick` opts a tooltip into click activation. Rather than fight the
 * dismissal Radix performs on pointerdown, the trigger records whether the
 * tooltip was open *at* pointerdown and then commits the opposite on click.
 * That is order-independent: it produces the same result whether or not Radix
 * closed the tooltip in between.
 *
 * After a click-to-close the pointer is still parked on the trigger, where any
 * movement would reopen it. `clickClosedRef` blocks that reopen until the
 * pointer leaves.
 */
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
  // Mirrors the last value this component committed: the click handler runs
  // before React re-renders, so it must not read state from its closure.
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

  /**
   * Always run Radix in controlled mode.
   *
   * Radix decides "controlled vs uncontrolled" with `prop !== undefined`
   * (react-use-controllable-state). Uncontrolled mode looks tempting, but it
   * defers the open notification: the state change is reported from a `useEffect`
   * *after* the content has mounted, and that notification dispatches
   * `TOOLTIP_OPEN` on `document`. Every `TooltipContent` listens for that event
   * to close its siblings — so the tooltip that just opened also closes itself
   * one tick later. Measured in Preact: `onOpenChange(true)` immediately
   * followed by `onOpenChange(false)`, both from the same effect flush, with no
   * pointer, click, scroll or focus event in between.
   *
   * Controlled mode sidesteps it: the notification fires synchronously inside
   * the pointer handler, before the content exists, so there is no listener to
   * hear it yet. That means we must also own the write-back — without
   * `onOpenChange` wired to `commit`, our state never changes and hover would
   * never open anything.
   */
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
