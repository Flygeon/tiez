import * as React from "react";
import { cn } from "../../lib/utils";

export interface EmptyStateProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  icon?: React.ReactNode;
  title: React.ReactNode;
  action?: React.ReactNode;
}

export const EmptyState = React.forwardRef<HTMLDivElement, EmptyStateProps>(
  ({ className, icon, title, action, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border bg-surface-raised px-6 py-12 text-center",
        className,
      )}
      {...props}
    >
      {icon ? (
        <span
          className="grid size-10 place-items-center rounded-full bg-surface-muted text-subtle-foreground [&_svg]:size-5"
          aria-hidden
        >
          {icon}
        </span>
      ) : null}
      <p className="text-sm font-medium text-foreground">{title}</p>
      {action}
    </div>
  ),
);
EmptyState.displayName = "EmptyState";
