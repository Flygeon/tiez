import * as React from "react";
import { cn } from "../../lib/utils";

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Adds hover affordance for cards that act as a whole-card link. */
  interactive?: boolean;
  /** Staggers direct children in on mount — use on a card grid's wrapper. */
  stagger?: boolean;
}

export const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ className, interactive = false, stagger = false, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "rounded-card border border-card-border bg-card text-card-foreground",
        interactive &&
          "cursor-pointer lift hover:border-border-strong hover:bg-card-hover",
        stagger && "fds-stagger",
        className,
      )}
      {...props}
    />
  ),
);
Card.displayName = "Card";

export const CardMedia = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "aspect-video w-full overflow-hidden bg-card-media [&>img]:size-full [&>img]:object-cover [&>picture]:contents",
      className,
    )}
    {...props}
  />
));
CardMedia.displayName = "CardMedia";

export const CardHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("flex flex-col gap-1 p-4", className)} {...props} />
));
CardHeader.displayName = "CardHeader";

export const CardTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h3
    ref={ref}
    className={cn(
      "text-sm font-semibold tracking-tight text-card-foreground",
      className,
    )}
    {...props}
  />
));
CardTitle.displayName = "CardTitle";

export const CardContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("px-4 pb-4 text-sm text-muted-foreground", className)}
    {...props}
  />
));
CardContent.displayName = "CardContent";

export const CardFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "flex items-center gap-2 border-t border-card-border px-4 py-2.5",
      className,
    )}
    {...props}
  />
));
CardFooter.displayName = "CardFooter";
