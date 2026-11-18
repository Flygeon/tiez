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

    return (
      <div
        ref={ref}
        role="radiogroup"
        aria-disabled={disabled || undefined}
        className={cn(
          "inline-flex items-center gap-0.5 rounded-md border border-border bg-surface-muted p-0.5",
          className,
        )}
        onKeyDown={handleKeyDown}
        {...props}
      >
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
      // Roving tabindex: a radiogroup is one tab stop, and the arrow keys move
      // within it. Without this every item would be tabbable.
      tabIndex={isDisabled ? -1 : selected ? 0 : -1}
      data-state={selected ? "on" : "off"}
      data-value={value}
      disabled={isDisabled}
      onClick={handleClick}
      className={cn(
        "press-flat inline-flex h-7 items-center justify-center gap-1.5 rounded-sm px-3 text-xs font-medium text-muted-foreground",
        "hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
        "disabled:pointer-events-none disabled:opacity-50",
        "data-[state=on]:bg-surface-raised data-[state=on]:text-foreground data-[state=on]:shadow-2xs",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
});
SegmentedItem.displayName = "SegmentedItem";
