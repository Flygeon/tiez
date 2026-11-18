import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * Reaction — a counted, toggleable response to a piece of content.
 *
 * Separate from Badge and from Button because a reaction is a stateful control:
 * it is pressed or not, it counts, and the count animates when it changes.
 * Modelling it as "Button with a number" forces every call site to re-invent
 * the pressed styling and the optimistic count.
 *
 * The count is intentionally presentational (`count` in, `onPressedChange`
 * out): whether a click is optimistic, rate-limited or requires a round trip
 * belongs to the caller.
 */

/** Compact count: 1200 -> 1.2k, 12000 -> 12k, below 1000 stays exact. */
function formatCount(value: number): string {
  if (value < 1000) return String(value);
  const thousands = value / 1000;
  // 9.95k would round to 10.0k; drop the decimal there instead.
  const rounded = thousands >= 10 ? Math.round(thousands) : Math.round(thousands * 10) / 10;
  return `${rounded}k`;
}

const reactionVariants = cva(
  [
    "press-flat inline-flex select-none items-center justify-center gap-1 rounded-md font-medium",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
    "disabled:pointer-events-none disabled:opacity-45",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  ].join(" "),
  {
    variants: {
      variant: {
        // Resting state is a quiet chip; the pressed state borrows the primary
        // tint rather than the primary fill, so a row of reactions never
        // competes with the one primary button on the screen.
        default:
          "border border-border bg-transparent text-muted-foreground hover:border-border-strong hover:text-foreground",
        filled:
          "border border-border bg-surface-muted text-muted-foreground hover:text-foreground",
        ghost:
          "border border-transparent bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
      },
      size: {
        xs: "h-6 px-1.5 text-2xs [&_svg]:size-3",
        sm: "h-7 px-2 text-xs [&_svg]:size-3.5",
        md: "h-8 px-2.5 text-xs [&_svg]:size-4",
      },
    },
    defaultVariants: { variant: "default", size: "sm" },
  },
);

export interface ReactionProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange">,
    VariantProps<typeof reactionVariants> {
  /** Icon shown before the count. */
  icon?: React.ReactNode;
  /** Current count. */
  count: number;
  /** Whether the current user has reacted. */
  pressed?: boolean;
  onPressedChange?: (pressed: boolean) => void;
  /** Hide the count entirely (icon-only reaction). */
  hideCount?: boolean;
}

export const Reaction = React.forwardRef<HTMLButtonElement, ReactionProps>(
  (
    {
      className,
      variant,
      size,
      icon,
      count,
      pressed = false,
      onPressedChange,
      hideCount = false,
      onClick,
      ...props
    },
    ref,
  ) => {
    const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
      onClick?.(event);
      if (event.defaultPrevented) return;
      onPressedChange?.(!pressed);
    };

    return (
      <button
        ref={ref}
        type="button"
        aria-pressed={pressed}
        data-state={pressed ? "on" : "off"}
        onClick={handleClick}
        className={cn(
          reactionVariants({ variant, size }),
          pressed &&
            "border-primary-subtle bg-primary-subtle text-primary-strong hover:border-primary-subtle hover:text-primary-strong",
          className,
        )}
        {...props}
      >
        {icon}
        {hideCount ? null : (
          <span className="font-mono tabular-nums">{formatCount(count)}</span>
        )}
      </button>
    );
  },
);
Reaction.displayName = "Reaction";

export interface ReactionGroupProps
  extends React.HTMLAttributes<HTMLDivElement> {
  /** Vertical space between wrapped rows. */
  gap?: "sm" | "md";
}

/**
 * ReactionGroup — lays reactions out in a wrapping row with a shared baseline.
 */
export const ReactionGroup = React.forwardRef<HTMLDivElement, ReactionGroupProps>(
  ({ className, gap = "sm", ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "flex flex-wrap items-center",
        gap === "sm" ? "gap-1" : "gap-2",
        className,
      )}
      {...props}
    />
  ),
);
ReactionGroup.displayName = "ReactionGroup";

export { reactionVariants };
