import * as React from "react";
import { cn } from "../../lib/utils";

export const Field = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("flex flex-col gap-1.5", className)} {...props} />
));
Field.displayName = "Field";

export const FieldGroup = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { stagger?: boolean }
>(({ className, stagger = false, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex flex-col gap-4", stagger && "fds-stagger", className)}
    {...props}
  />
));
FieldGroup.displayName = "FieldGroup";

export const FieldLabel = React.forwardRef<
  HTMLLabelElement,
  React.LabelHTMLAttributes<HTMLLabelElement>
>(({ className, ...props }, ref) => (
  <label
    ref={ref}
    className={cn(
      "flex items-center gap-1.5 text-xs font-medium text-foreground",
      className,
    )}
    {...props}
  />
));
FieldLabel.displayName = "FieldLabel";

export const FieldHint = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn("text-2xs text-muted-foreground", className)}
    {...props}
  />
));
FieldHint.displayName = "FieldHint";

export const FieldError = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    role="alert"
    className={cn("text-2xs text-destructive", className)}
    {...props}
  />
));
FieldError.displayName = "FieldError";
