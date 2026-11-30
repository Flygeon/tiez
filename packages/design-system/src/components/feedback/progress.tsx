import * as React from "react";
import { cn } from "../../lib/utils";

export interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: number;
  max?: number;
  indeterminate?: boolean;
  size?: "sm" | "md";
}

export const Progress = React.forwardRef<HTMLDivElement, ProgressProps>(
  (
    { className, value, max = 100, indeterminate = false, size = "md", ...props },
    ref,
  ) => {
    const pct = Math.min(Math.max(((value ?? 0) / max) * 100, 0), 100);

    return (
      <div
        ref={ref}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={indeterminate ? undefined : value}
        className={cn(
          "relative w-full overflow-hidden rounded-full bg-control-track",
          size === "sm" ? "h-1" : "h-1.5",
          className,
        )}
        {...props}
      >
        {indeterminate ? (
          <div className="h-full w-1/3 rounded-full bg-primary animate-progress-sweep" />
        ) : (
          <div
            className="fds-progress-grow h-full rounded-full bg-primary transition-[width] duration-[var(--duration-base)] ease-[var(--ease-out-quad)]"
            style={{ width: `${pct}%` }}
          />
        )}
      </div>
    );
  },
);
Progress.displayName = "Progress";
