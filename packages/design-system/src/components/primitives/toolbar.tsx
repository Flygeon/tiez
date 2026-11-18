import * as React from "react";
import * as ToolbarPrimitive from "@radix-ui/react-toolbar";
import { cn } from "../../lib/utils";

export const ToolbarRoot = React.forwardRef<
  React.ComponentRef<typeof ToolbarPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ToolbarPrimitive.Root>
>(({ className, ...props }, ref) => (
  <ToolbarPrimitive.Root
    ref={ref}
    className={cn(
      "flex w-full items-center gap-0.5 rounded-t-lg border-b border-editor-toolbar-border",
      "bg-editor-toolbar-bg px-2 py-1.5",
      className,
    )}
    {...props}
  />
));
ToolbarRoot.displayName = "ToolbarRoot";

export const ToolbarGroup = React.forwardRef<
  React.ComponentRef<typeof ToolbarPrimitive.Button>,
  React.ComponentPropsWithoutRef<typeof ToolbarPrimitive.Button>
>(({ className, ...props }, ref) => (
  <ToolbarPrimitive.Button
    ref={ref}
    className={cn(
      "inline-flex size-8 items-center justify-center rounded-md text-muted-foreground",
      "transition-colors duration-[var(--duration-fast)] ease-[var(--ease-out-quad)]",
      "hover:bg-accent hover:text-foreground",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      "data-[state=on]:bg-primary-subtle data-[state=on]:text-primary-strong",
      "[&_svg]:size-4 [&_svg]:shrink-0",
      className,
    )}
    {...props}
  />
));
ToolbarGroup.displayName = "ToolbarGroup";

export const ToolbarSeparator = React.forwardRef<
  React.ComponentRef<typeof ToolbarPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof ToolbarPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <ToolbarPrimitive.Separator
    ref={ref}
    className={cn("mx-1 h-5 w-px shrink-0 bg-editor-toolbar-border", className)}
    {...props}
  />
));
ToolbarSeparator.displayName = "ToolbarSeparator";
