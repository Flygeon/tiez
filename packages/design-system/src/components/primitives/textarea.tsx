import * as React from "react";
import { cn } from "../../lib/utils";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      "flex min-h-20 w-full resize-y rounded-md border border-input bg-surface-raised px-3 py-2",
      "font-sans text-sm text-foreground shadow-2xs",
      "transition-[border-color,box-shadow] duration-[var(--duration-fast)] ease-[var(--ease-out-quad)]",
      "placeholder:text-subtle-foreground",
      "hover:border-border-strong",
      // See input.tsx: press clears the resting shadow rather than the border,
      // because `active:` wins over `focus-visible:` at equal specificity.
      "active:shadow-none",
      "focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      "disabled:cursor-not-allowed disabled:opacity-50",
      "aria-[invalid=true]:border-destructive",
      className,
    )}
    {...props}
  />
));
Textarea.displayName = "Textarea";
