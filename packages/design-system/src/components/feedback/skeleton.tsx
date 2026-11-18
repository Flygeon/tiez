import * as React from "react";
import { cn } from "../../lib/utils";

export type SkeletonProps = React.HTMLAttributes<HTMLDivElement>;

export const Skeleton = React.forwardRef<HTMLDivElement, SkeletonProps>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "relative overflow-hidden rounded-sm bg-skeleton h-4 w-full",
        className,
      )}
      {...props}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 animate-shimmer bg-gradient-to-r from-transparent via-skeleton-sheen to-transparent"
      />
    </div>
  ),
);
Skeleton.displayName = "Skeleton";
