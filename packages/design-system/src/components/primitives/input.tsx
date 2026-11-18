import * as React from "react";
import { cn } from "../../lib/utils";

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type = "text", ...props }, ref) => (
  <input
    ref={ref}
    type={type}
    className={cn(
      // `min-w-0` 让输入框在与按钮同排（后台搜索行之类）时能被压窄，
      // 否则 input 的固有宽度会撑破窄屏容器。
      "flex h-9 w-full min-w-0 rounded-md border border-input bg-surface-raised px-3 py-1",
      "font-sans text-sm text-foreground shadow-2xs",
      "transition-[border-color,box-shadow] duration-[var(--duration-fast)] ease-[var(--ease-out-quad)]",
      "placeholder:text-subtle-foreground",
      "hover:border-border-strong",
      // Press feedback clears the resting shadow instead of touching the
      // border: `active:` and `focus-visible:` share specificity and Tailwind
      // orders active last, so an active border would flicker grey-blue under
      // the cursor. `shadow-none` only zeroes `--tw-shadow`, leaving the
      // focus ring (a separate custom property) intact.
      "active:shadow-none",
      "focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      "disabled:cursor-not-allowed disabled:opacity-50",
      "aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-destructive/25",
      className,
    )}
    {...props}
  />
));
Input.displayName = "Input";
