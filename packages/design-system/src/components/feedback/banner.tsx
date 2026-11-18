import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "lucide-react";
import { cn } from "../../lib/utils";

export const bannerVariants = cva(
  "flex w-full items-start gap-3 rounded-md border px-3.5 py-3 text-sm",
  {
    variants: {
      variant: {
        neutral: "border-border bg-surface-muted text-foreground",
        info: "border-info/30 bg-info-subtle text-info-strong",
        success: "border-success/30 bg-success-subtle text-success-strong",
        warning: "border-warning/30 bg-warning-subtle text-warning-strong",
        destructive:
          "border-destructive/30 bg-destructive-subtle text-destructive-strong",
      },
    },
    defaultVariants: { variant: "neutral" },
  },
);

export interface BannerProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "title">,
    VariantProps<typeof bannerVariants> {
  title?: React.ReactNode;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
}

export const Banner = React.forwardRef<HTMLDivElement, BannerProps>(
  (
    {
      className,
      variant,
      title,
      icon,
      action,
      onDismiss,
      dismissLabel,
      children,
      ...props
    },
    ref,
  ) => (
    <div
      ref={ref}
      className={cn(bannerVariants({ variant }), className)}
      {...props}
    >
      {icon ? (
        <span className="mt-0.5 shrink-0 [&_svg]:size-4" aria-hidden>
          {icon}
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {title ? <div className="font-medium">{title}</div> : null}
        {children ? <div className="text-xs opacity-90">{children}</div> : null}
      </div>
      {action}
      {onDismiss ? (
        <button
          type="button"
          aria-label={dismissLabel ?? "关闭"}
          onClick={onDismiss}
          className="shrink-0 rounded-sm p-0.5 press-flat opacity-60 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  ),
);
Banner.displayName = "Banner";
