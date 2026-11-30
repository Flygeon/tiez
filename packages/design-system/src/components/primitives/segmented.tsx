import * as React from "react";
import { cn } from "../../lib/utils";

interface SegmentedContextValue {
  value: string;
  onValueChange: (value: string) => void;
  disabled: boolean;
}

const SegmentedContext = React.createContext<SegmentedContextValue | null>(null);

export interface SegmentedProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "onChange"> {
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
}

export const Segmented = React.forwardRef<HTMLDivElement, SegmentedProps>(
  (
    {
      className,
      value,
      onValueChange,
      disabled = false,
      onKeyDown,
      children,
      ...props
    },
    ref,
  ) => {
    const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      onKeyDown?.(event);
      if (event.defaultPrevented || disabled) return;

      const items = Array.from(
        event.currentTarget.querySelectorAll<HTMLButtonElement>(
          '[role="radio"]:not([disabled])',
        ),
      );
      if (items.length === 0) return;

      const focusedIndex = items.findIndex(
        (item) => item === document.activeElement,
      );
      const checkedIndex = items.findIndex(
        (item) => item.getAttribute("aria-checked") === "true",
      );
      const baseIndex =
        focusedIndex >= 0 ? focusedIndex : checkedIndex >= 0 ? checkedIndex : 0;

      let nextIndex: number;
      switch (event.key) {
        case "ArrowRight":
          nextIndex = (baseIndex + 1) % items.length;
          break;
        case "ArrowLeft":
          nextIndex = (baseIndex - 1 + items.length) % items.length;
          break;
        case "Home":
          nextIndex = 0;
          break;
        case "End":
          nextIndex = items.length - 1;
          break;
        default:
          return;
      }

      event.preventDefault();
      const nextItem = items[nextIndex];
      if (!nextItem) return;
      nextItem.focus();
      const nextValue = nextItem.dataset.value;
      if (nextValue !== undefined) onValueChange(nextValue);
    };

    // 选中底块是一块独立的滑块，按选中项的 offsetLeft/宽度走 transform；transition 天然可在中途改向
    const rootRef = React.useRef<HTMLDivElement | null>(null);
    const setRefs = (node: HTMLDivElement | null) => {
      rootRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    };
    const [thumb, setThumb] = React.useState<{ x: number; w: number } | null>(
      null,
    );
    React.useLayoutEffect(() => {
      const root = rootRef.current;
      if (!root) return;
      const measure = () => {
        const item = root.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
        setThumb(item ? { x: item.offsetLeft, w: item.offsetWidth } : null);
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(root);
      return () => observer.disconnect();
    }, [value, children]);
    const placed = React.useRef(false);
    const animate = placed.current;
    if (thumb) placed.current = true;

    return (
      <div
        ref={setRefs}
        role="radiogroup"
        aria-disabled={disabled || undefined}
        className={cn(
          "relative inline-flex items-center gap-0.5 rounded-md border border-border bg-surface-muted p-0.5",
          className,
        )}
        onKeyDown={handleKeyDown}
        {...props}
      >
        {thumb && (
          <span
            aria-hidden
            className={cn(
              "fds-segmented-thumb pointer-events-none absolute left-0 top-0.5 bottom-0.5 rounded-sm bg-surface-raised shadow-2xs",
              !animate && "fds-segmented-thumb-still",
            )}
            style={{ width: thumb.w, transform: `translateX(${thumb.x}px)` }}
          />
        )}
        <SegmentedContext.Provider value={{ value, onValueChange, disabled }}>
          {children}
        </SegmentedContext.Provider>
      </div>
    );
  },
);
Segmented.displayName = "Segmented";

export interface SegmentedItemProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  value: string;
}

export const SegmentedItem = React.forwardRef<
  HTMLButtonElement,
  SegmentedItemProps
>(({ className, value, disabled, onClick, children, ...props }, ref) => {
  const context = React.useContext(SegmentedContext);
  if (context === null) {
    throw new Error("SegmentedItem must be rendered inside <Segmented>.");
  }

  const selected = context.value === value;
  const isDisabled = context.disabled || disabled;

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    context.onValueChange(value);
  };

  return (
    <button
      ref={ref}
      type="button"
      role="radio"
      aria-checked={selected}
      // 漫游 tabindex：radiogroup 只占一个 tab 位，方向键在其内移动
      tabIndex={isDisabled ? -1 : selected ? 0 : -1}
      data-state={selected ? "on" : "off"}
      data-value={value}
      disabled={isDisabled}
      onClick={handleClick}
      className={cn(
        "press-flat inline-flex h-7 items-center justify-center gap-1.5 rounded-sm px-3 text-xs font-medium text-muted-foreground",
        "hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
        "disabled:pointer-events-none disabled:opacity-50",
        "relative data-[state=on]:text-foreground",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
});
SegmentedItem.displayName = "SegmentedItem";
